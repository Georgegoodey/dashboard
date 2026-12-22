"""The VOA's "Check your Council Tax band" lookup (https://www.tax.service.gov.uk/check-council-tax-band/search).

It has no API: a postcode is posted to a form and the answer is a table of every home in it (20 a page) with its band. This reads
that table slowly (one request every few seconds, one postcode at a time, stopping at the first sign of a challenge) and matches
the advert's address to the entries. Only the band is kept: the service's data is licensed for non-commercial viewing, so its
address list is never stored or shown.

Matching is deliberately cautious. An advert often names only a building or a street ("Rufus Lodge, Earlsfield"), so the result
is the band when every matching entry has the same one, and otherwise the range of bands, never a guess.
"""
import re
from dataclasses import dataclass, field
from typing import Any

import httpx
from selectolax.lexbor import LexborHTMLParser

from app.pipeline.normalise import normalise_address
from app.sources.base import Blocked, Throttle

BASE = "https://www.tax.service.gov.uk/check-council-tax-band/search"
HEADERS = {"User-Agent": "lettings-finder (personal tool; one postcode every few seconds)", "Accept-Language": "en-GB,en;q=0.9"}
MAX_PAGES = 10                       # 20 entries a page: a postcode with more than 200 homes is read in part
NO_RESULTS = re.compile(r"no (properties|results)|could not find|cannot find any", re.I)
TOTAL = re.compile(r"of\s+([\d,]+)\s+results", re.I)
SKIP_WORDS = {"flat", "flats", "apartment", "apt", "the", "london"}     # carry no information about which home is meant


class Unreadable(Blocked):
    """A page that is neither results nor "nothing found". The run stops, but it may be this postcode's page alone."""


@dataclass
class Entry:
    address: str
    band: str


@dataclass
class Lookup:
    entries: list[Entry] = field(default_factory=list)
    total: int = 0
    pages: int = 0
    partial: bool = False       # there were more pages than it was allowed to read


@dataclass(frozen=True)
class Match:
    band: str | None            # set when every matching entry has this band
    kind: str | None            # home (one entry) or building (several, same band)
    possible: str | None        # otherwise the lowest and highest band among the matching entries, such as D-E
    candidates: int


def parse_results(html: str) -> tuple[list[Entry], int]:
    """(entries on this page, total results). Raises Unreadable if the page is neither results nor a
    plain 'nothing found'. A home struck off the list has "Deleted" for a band: it is in the total but is not an entry."""
    page = LexborHTMLParser(html)
    rows = page.css("#search-results-table tbody tr")
    entries = []
    for row in rows:
        cells = row.css("td")
        if len(cells) >= 2:
            band = cells[1].text(strip=True).upper()
            if re.fullmatch(r"[A-I]", band):
                entries.append(Entry(" ".join(cells[0].text(strip=True).split()), band))
    if entries:
        m = TOTAL.search(page.text())
        return entries, int(m.group(1).replace(",", "")) if m else len(entries)
    if page.css_first("#search-results-table") or NO_RESULTS.search(page.text()):
        return [], 0
    raise Unreadable("the council tax service returned a page this reader does not recognise (a challenge or a changed layout)")


def next_page(html: str) -> str | None:
    """The number in the page's own "Next" link; None on the last page. (The service has changed what its numbers start from.)"""
    link = LexborHTMLParser(html).css_first("a[rel=next]")
    return httpx.URL(link.attributes.get("href") or "").params.get("page") if link else None


def _csrf(html: str) -> str:
    field_ = LexborHTMLParser(html).css_first("input[name=csrfToken]")
    token = field_.attributes.get("value") if field_ else None
    if not token:
        raise Blocked("the council tax search page had no form token (a challenge or a changed layout)")
    return token


class Voa:
    """One shared pace for every lookup, so two jobs can never double the rate."""

    def __init__(self, throttle: Throttle | None = None) -> None:
        self.throttle = throttle or Throttle(4.0, 2.0)

    def new_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(headers=HEADERS, follow_redirects=True, timeout=30)

    async def _send(self, client: httpx.AsyncClient, method: str, url: str, **kwargs: Any) -> httpx.Response:
        await self.throttle.wait()
        r = await client.request(method, url, headers={"Referer": BASE}, **kwargs)
        if r.status_code in (403, 429) or "captcha" in r.text[:5000].lower():
            raise Blocked(f"the council tax service refused or challenged the request (HTTP {r.status_code})")
        r.raise_for_status()
        return r

    async def lookup(self, client: httpx.AsyncClient, postcode: str, max_pages: int = MAX_PAGES) -> Lookup:
        """Every entry for one postcode (up to max_pages pages)."""
        form = await self._send(client, "GET", BASE)
        first = await self._send(client, "POST", BASE, data={"csrfToken": _csrf(form.text), "postcode": postcode})
        token = first.url.params.get("postcode")
        entries, total = parse_results(first.text)
        out = Lookup(entries=entries, total=total, pages=1)
        page = next_page(first.text)
        while token and page:
            if out.pages >= max_pages:
                out.partial = True
                break
            r = await self._send(client, "GET", BASE, params={"postcode": token, "page": page})
            out.entries.extend(parse_results(r.text)[0])
            out.pages += 1
            page = next_page(r.text)
        return out


def _tokens(address: str) -> list[str]:
    return [w for w in normalise_address(address).split() if w not in SKIP_WORDS]


def match(address: str | None, entries: list[Entry]) -> Match:
    """Which band the advert's home has, from the entries of its postcode.

    The anchors are the advert's words (and numbers) that appear in some entry; an entry matches when it has all of them. The
    first part of the advert address (before the first comma) must contribute one, so an advert that only names an area
    ("Earlsfield, London") matches nothing instead of the whole postcode.
    """
    if not address or not entries:
        return Match(None, None, None, 0)
    seen = [set(_tokens(e.address)) for e in entries]
    known = set().union(*seen)
    head = {t for t in _tokens(address.split(",")[0]) if t in known}
    anchors = head | {t for t in _tokens(address) if t in known}
    if not head:
        return Match(None, None, None, 0)
    hits = [e for e, words in zip(entries, seen, strict=True) if anchors <= words]
    if not hits:
        return Match(None, None, None, 0)
    bands = sorted({e.band for e in hits})
    if len(bands) == 1:
        return Match(bands[0], "home" if len(hits) == 1 else "building", None, len(hits))
    return Match(None, None, f"{bands[0]}-{bands[-1]}", len(hits))
