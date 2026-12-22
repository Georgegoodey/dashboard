"""Council tax: the band stated in adverts, the VOA lookup (reading, matching, the job) and the charges in v_properties."""
import csv
from collections.abc import Iterator
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.database import Database
from app.jobs import tasks
from app.jobs.tasks import voa_bands
from app.main import create_app
from app.repositories import areas, council_tax, listings
from app.services import postcodes, voa
from app.services.voa import Entry, Lookup, Voa, match, parse_results
from app.sources.base import Blocked, Throttle
from tests.test_repositories import raw
from tests.test_scrape_sources import FakePortal, runtime
from tests.test_scrape_sources import listing as portal_listing

FIXTURES = Path(__file__).parent / "fixtures"
RATES = Path(__file__).resolve().parents[1] / "app" / "data" / "council_tax_2026_27.csv"
BANDS = "ABCDEFGH"


# ── the band stated in an advert ────────────────────────────────────────────────────────────────────────────────

def stated(db: Database, headline: str | None = None, description: str | None = None, features: str = "[]") -> str | None:
    row = db.fetch_one("SELECT listing_council_tax_band(%s, %s, %s::jsonb) AS b", (headline, description, features))
    assert row is not None
    band: str | None = row["b"]
    return band


@pytest.mark.integration
@pytest.mark.parametrize("text, band", [
    ("Council Tax Band C.", "C"), ("council tax band: d", "D"), ("Council Tax Band G Camden", "G"), ("Council Tax - Band B", "B"),
    ("Council tax band is E", "E"), ("Council Tax Band (F)", "F"), ("Band H council tax", "H"), ("COUNCIL TAX BAND A", "A"),
    ("Council tax included in the rent", None), ("Council tax is a monthly cost", None), ("Council tax band applies", None),
    ("Council Tax Band: TBC", None), ("Pets considered. Council tax band to be confirmed", None), ("A bright flat", None),
])
def test_the_band_is_read_from_the_text(db: Database, text: str, band: str | None) -> None:
    assert stated(db, None, text) == band
    assert stated(db, text) == band                                         # also from the headline
    assert stated(db, None, None, f'["{text}"]') == band                    # and from the bullet points


@pytest.mark.integration
def test_the_stated_band_follows_the_advert_when_its_details_arrive(db: Database) -> None:
    lid, _ = listings.insert_new(db, raw("1"))
    assert db.fetch_one("SELECT council_tax_band AS b FROM listings WHERE id = %s", (lid,)) == {"b": None}
    item = raw("1")
    item.description, item.has_detail = "Lovely flat. Council Tax Band D.", True
    listings.save_detail(db, lid, item)
    assert db.fetch_one("SELECT council_tax_band AS b FROM listings WHERE id = %s", (lid,)) == {"b": "D"}


# ── the charges ─────────────────────────────────────────────────────────────────────────────────────────────────

@pytest.mark.integration
def test_every_england_authority_has_all_eight_bands(db: Database) -> None:
    n = db.fetch_one("SELECT count(DISTINCT ons_code) AS a, count(*) AS rows FROM council_tax_rates WHERE financial_year = '2026-27'")
    assert n == {"a": 296, "rows": 296 * 8}
    assert db.fetch_one("SELECT annual_gbp FROM council_tax_rates WHERE authority = 'Wandsworth' AND band = 'D'") == {"annual_gbp": Decimal("1028.21")}


def test_the_bands_follow_the_statutory_ratios() -> None:
    """Band D is 9/9; A 6/9 ... H 18/9. A drift beyond a pound of rounding means a column was misread."""
    ratios = dict(zip(BANDS, (6, 7, 8, 9, 11, 13, 15, 18), strict=True))
    with RATES.open(encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            d = float(r["band_d"])
            for b, k in ratios.items():
                assert abs(float(r[f"band_{b.lower()}"]) - d * k / 9) < 1.0, (r["authority"], b)


@pytest.mark.integration
def test_authority_names_are_unique_so_the_borough_join_cannot_double_rows(db: Database) -> None:
    dup = db.fetch_all("SELECT lower(authority) FROM council_tax_rates WHERE band = 'A' AND financial_year = '2026-27' "
                       "GROUP BY 1 HAVING count(*) > 1")
    assert dup == []


# ── reading the VOA page ────────────────────────────────────────────────────────────────────────────────────────

def test_a_results_page_is_read() -> None:
    entries, total = parse_results((FIXTURES / "voa_results.html").read_text(encoding="utf-8"))
    assert total == 70 and [e.band for e in entries] == ["D", "D", "E", "F"]
    assert entries[0].address == "FLAT 3, RUFUS LODGE, 22-34 RAVENSBURY TERRACE, WIMBLEDON, SW18 4UP"


def test_a_no_results_page_is_an_empty_answer() -> None:
    assert parse_results((FIXTURES / "voa_no_results.html").read_text(encoding="utf-8")) == ([], 0)


def test_an_unrecognised_page_stops_the_reader() -> None:
    with pytest.raises(Blocked):
        parse_results("<html><body><h1>Are you a robot?</h1></body></html>")


def service(pages: int, rows_per_page: int = 20, *, challenge_at: int | None = None, first: int = 1,
            deleted: int = 0) -> tuple[httpx.MockTransport, list[tuple[str, str]]]:
    """A stand-in for the VOA service: a form with a token, a POST that redirects, then `pages` pages of results numbered from
    `first`, each ending with `deleted` homes that were struck off the list."""
    seen: list[tuple[str, str]] = []

    def result_page(n: int) -> str:
        band = ["Deleted" if i >= rows_per_page - deleted else BANDS[(n + i) % 8] for i in range(rows_per_page)]
        body = "".join(f'<tr><td><a href="/p/{n}-{i}">{n * 100 + i} TEST ROAD, SW1A 1AA</a></td><td>{band[i]}</td><td>Test</td></tr>'
                       for i in range(rows_per_page))
        link = f'<a rel="next" href="/check-council-tax-band/search?postcode=opaque&amp;page={n + 1}">Next</a>' if n + 1 < first + pages else ""
        assert first <= n < first + pages, "asked for a page past the end"
        return (f'<html><body><main><div>Showing 1 - 20 of {pages * rows_per_page} results</div>'
                f'<table id="search-results-table"><tbody>{body}</tbody></table>{link}</main></body></html>')

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, request.url.path + ("?" + request.url.query.decode() if request.url.query else "")))
        if challenge_at is not None and len(seen) == challenge_at:
            return httpx.Response(429)
        if request.method == "GET" and not request.url.params:
            return httpx.Response(200, text='<form><input type="hidden" name="csrfToken" value="tok-123"><input name="postcode"></form>')
        if request.method == "POST":
            assert b"csrfToken=tok-123" in request.content and b"postcode=SW1A+1AA" in request.content
            return httpx.Response(303, headers={"Location": "/check-council-tax-band/search?postcode=opaque"})
        assert request.url.params["postcode"] == "opaque"
        return httpx.Response(200, text=result_page(int(request.url.params.get("page", str(first)))))

    return httpx.MockTransport(handler), seen


@pytest.mark.parametrize("first", [0, 1])           # the service numbered its pages from 0, then from 1
async def test_every_page_of_a_postcode_is_read_once_in_order(first: int) -> None:
    transport, seen = service(pages=3, first=first)
    v = Voa(Throttle(0, 0))
    async with httpx.AsyncClient(transport=transport, follow_redirects=True, base_url="https://example.test") as client:
        found = await v.lookup(client, "SW1A 1AA")
    assert found.total == 60 and len({e.address for e in found.entries}) == 60 == len(found.entries) and found.pages == 3 and not found.partial
    assert [m for m, _ in seen] == ["GET", "POST", "GET", "GET", "GET"]
    assert seen[-2][1].endswith(f"page={first + 1}") and seen[-1][1].endswith(f"page={first + 2}")       # the first came with the redirect


async def test_deleted_homes_do_not_send_it_past_the_last_page() -> None:
    transport, seen = service(pages=2, deleted=15)
    async with httpx.AsyncClient(transport=transport, follow_redirects=True, base_url="https://example.test") as client:
        found = await Voa(Throttle(0, 0)).lookup(client, "SW1A 1AA")
    assert found.total == 40 and len(found.entries) == 10 and found.pages == 2 and not found.partial and len(seen) == 4


def test_a_page_past_the_end_is_empty_not_a_challenge() -> None:
    html = '<div>Showing 21 - 7 of 7 results</div><table id="search-results-table"><thead><tr><th>Address</th></tr></thead></table>'
    assert parse_results(html) == ([], 0)


async def test_a_large_postcode_is_read_in_part_not_without_end() -> None:
    transport, seen = service(pages=30)
    v = Voa(Throttle(0, 0))
    async with httpx.AsyncClient(transport=transport, follow_redirects=True, base_url="https://example.test") as client:
        found = await v.lookup(client, "SW1A 1AA", max_pages=4)
    assert found.pages == 4 and found.partial and len(seen) == 3 + 3


async def test_a_refusal_stops_the_lookup() -> None:
    transport, _ = service(pages=3, challenge_at=2)
    async with httpx.AsyncClient(transport=transport, follow_redirects=True, base_url="https://example.test") as client:
        with pytest.raises(Blocked):
            await Voa(Throttle(0, 0)).lookup(client, "SW1A 1AA")


# ── matching an advert to the entries ───────────────────────────────────────────────────────────────────────────

ENTRIES = [Entry(f"FLAT {n}, RUFUS LODGE, 22-34 RAVENSBURY TERRACE, WIMBLEDON, SW18 4UP", "D" if n < 35 else "E") for n in range(1, 41)] + [
    Entry("7 WANDLE PLACE, LONDON, SW18 4UP", "F"), Entry("8 WANDLE PLACE, LONDON, SW18 4UP", "F"), Entry("9 WANDLE PLACE, LONDON, SW18 4UP", "C")]


def test_a_flat_number_picks_one_entry() -> None:
    assert match("Flat 3, Rufus Lodge, Earlsfield, SW18", ENTRIES) == voa.Match("D", "home", None, 1)
    assert match("Apartment 35, Rufus Lodge, SW18", ENTRIES) == voa.Match("E", "home", None, 1)
    assert match("9 Wandle Place, Earlsfield", ENTRIES) == voa.Match("C", "home", None, 1)


def test_flat_3_is_not_flat_35_or_13() -> None:
    assert match("Flat 13, Rufus Lodge", ENTRIES).candidates == 1 and match("Flat 13, Rufus Lodge", ENTRIES).band == "D"


def test_a_building_with_one_band_gets_it() -> None:
    only_f = [e for e in ENTRIES if e.band == "F"]
    assert match("Wandle Place, Earlsfield", only_f) == voa.Match("F", "building", None, 2)


def test_a_building_with_several_bands_gets_the_range_not_a_guess() -> None:
    m = match("Rufus Lodge, Earlsfield, Wimbledon, SW18", ENTRIES)
    assert m == voa.Match(None, None, "D-E", 40)
    assert match("Wandle Place, SW18", ENTRIES).possible == "C-F"


def test_an_advert_naming_only_an_area_matches_nothing() -> None:
    assert match("Earlsfield, London SW18", ENTRIES) == voa.Match(None, None, None, 0)
    assert match("Earlsfield, SW18", ENTRIES) == voa.Match(None, None, None, 0)


def test_unknown_or_missing_things_match_nothing() -> None:
    assert match("Some Other House, SW18", ENTRIES).candidates == 0
    assert match(None, ENTRIES).candidates == 0 and match("Flat 3, Rufus Lodge", []).candidates == 0


# ── the job and the view ────────────────────────────────────────────────────────────────────────────────────────

class FakeVoa:
    """The VOA service with its answers prepared; nothing goes out on the network."""

    def __init__(self, answers: dict[str, Lookup | Exception]) -> None:
        self.answers = answers
        self.asked: list[str] = []

    def new_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient()

    async def lookup(self, client: httpx.AsyncClient, postcode: str) -> Lookup:
        self.asked.append(postcode)
        answer = self.answers[postcode]
        if isinstance(answer, Exception):
            raise answer
        return answer


def home(db: Database, lid: str, address: str, postcode: str, *, description: str | None = None, borough: str = "Wandsworth") -> int:
    item = raw(lid, address=address, postcode=postcode, rent="2000")
    item.description = description
    _, pid = listings.insert_new(db, item)
    db.execute("UPDATE properties SET borough = %s WHERE id = %s", (borough, pid))
    return pid


def view(db: Database, pid: int) -> dict[str, Any]:
    row = db.fetch_one("SELECT council_tax_band, council_tax_source, council_tax_possible, council_tax_pa, council_tax_pcm "
                       "FROM v_properties WHERE id = %s", (pid,))
    assert row is not None
    return dict(row)


@pytest.mark.integration
async def test_the_job_stores_bands_and_ranges_and_remembers_the_postcode(db: Database) -> None:
    flat = home(db, "1", "Flat 3, Rufus Lodge, SW18", "SW18 4UP")
    block = home(db, "2", "Rufus Lodge, Earlsfield, SW18", "SW18 4UP")
    other = home(db, "3", "Nowhere House, SW18", "SW18 4UP")
    fake = FakeVoa({"SW18 4UP": Lookup(ENTRIES, total=len(ENTRIES), pages=3)})
    stats = await voa_bands(SimpleNamespace(db=db, voa=fake))      # type: ignore[arg-type]
    assert fake.asked == ["SW18 4UP"] and stats["postcodes"] == 1 and stats["homes"] == 3
    assert (stats["banded"], stats["ranged"], stats["unmatched"], stats["postcodes_pending"]) == (1, 1, 1, 0)
    rows = {r["id"]: r for r in db.fetch_all("SELECT id, voa_band, voa_match, voa_possible, voa_checked_at FROM properties")}
    assert (rows[flat]["voa_band"], rows[flat]["voa_match"], rows[flat]["voa_possible"]) == ("D", "home", None)
    assert (rows[block]["voa_band"], rows[block]["voa_possible"]) == (None, "D-E") and rows[other]["voa_band"] is None
    assert all(r["voa_checked_at"] for r in rows.values())
    assert db.fetch_one("SELECT status, entries, pages FROM voa_lookups") == {"status": "ok", "entries": 43, "pages": 3}


@pytest.mark.integration
async def test_a_refusal_stops_the_job_and_leaves_the_postcode_for_later(db: Database) -> None:
    home(db, "1", "1 Foo Road, SW1A", "SW1A 1AA")
    home(db, "2", "2 Bar Road, SW1A", "SW1A 2AA")
    fake = FakeVoa({"SW1A 1AA": Blocked("challenged"), "SW1A 2AA": Lookup()})
    stats = await voa_bands(SimpleNamespace(db=db, voa=fake))      # type: ignore[arg-type]
    assert stats["blocked"] == "challenged" and stats["postcodes"] == 0 and len(fake.asked) == 1
    assert db.fetch_all("SELECT * FROM voa_lookups") == [] and len(council_tax.pending_postcodes(db, 10)) == 2


@pytest.mark.integration
async def test_an_unreadable_postcode_does_not_hold_up_the_rest(db: Database) -> None:
    home(db, "1", "1 Foo Road, SW1A", "SW1A 1AA")
    home(db, "2", "2 Bar Road, SW1A", "SW1A 2AA")
    rt = SimpleNamespace(db=db, voa=FakeVoa({"SW1A 1AA": voa.Unreadable("odd page"), "SW1A 2AA": Lookup()}))
    first = await voa_bands(rt)      # type: ignore[arg-type]
    assert first["blocked"] == "odd page" and rt.voa.asked == ["SW1A 1AA"]               # it still stops at once
    second = await voa_bands(rt)     # type: ignore[arg-type]
    assert "blocked" not in second and rt.voa.asked == ["SW1A 1AA", "SW1A 2AA"]          # and the next run moves on


@pytest.mark.integration
async def test_a_failed_postcode_is_retried_after_a_day_and_a_read_one_after_months(db: Database) -> None:
    home(db, "1", "1 Foo Road, SW1A", "SW1A 1AA")
    fake = FakeVoa({"SW1A 1AA": httpx.ReadTimeout("slow")})
    stats = await voa_bands(SimpleNamespace(db=db, voa=fake))      # type: ignore[arg-type]
    assert stats["errors"] == 1 and council_tax.pending_postcodes(db, 10) == []
    db.execute("UPDATE voa_lookups SET checked_at = now() - interval '2 days'")
    assert council_tax.pending_postcodes(db, 10) == ["SW1A 1AA"]
    council_tax.save_lookup(db, "SW1A 1AA", "ok", 5, 1)
    db.execute("UPDATE voa_lookups SET checked_at = now() - interval '30 days'")
    assert council_tax.pending_postcodes(db, 10) == []
    db.execute("UPDATE voa_lookups SET checked_at = now() - interval '200 days'")
    assert council_tax.pending_postcodes(db, 10) == ["SW1A 1AA"]


@pytest.mark.integration
def test_postcodes_with_the_most_unbanded_homes_are_read_first(db: Database) -> None:
    home(db, "1", "1 A Road", "SW1A 1AA", description="Council Tax Band C")
    home(db, "2", "2 B Road", "SW1A 2BB")
    home(db, "3", "3 B Road", "SW1A 2BB")
    assert council_tax.pending_postcodes(db, 10) == ["SW1A 2BB", "SW1A 1AA"]


@pytest.mark.integration
def test_the_view_prefers_the_voa_then_the_advert_then_the_range(db: Database) -> None:
    both = home(db, "1", "1 A Road", "SW1A 1AA", description="Council Tax Band C")
    advert = home(db, "2", "2 A Road", "SW1A 1AA", description="Council Tax Band B")
    ranged = home(db, "3", "3 A Road", "SW1A 1AA")
    nothing = home(db, "4", "4 A Road", "SW1A 1AA")
    db.execute("UPDATE properties SET voa_band = 'D', voa_match = 'home' WHERE id = %s", (both,))
    db.execute("UPDATE properties SET voa_possible = 'D-E' WHERE id = %s", (ranged,))
    v = view(db, both)
    assert (v["council_tax_band"], v["council_tax_source"]) == ("D", "voa") and float(v["council_tax_pa"]) == 1028.21
    assert float(v["council_tax_pcm"]) == round(1028.21 / 12, 2)
    v = view(db, advert)
    assert (v["council_tax_band"], v["council_tax_source"], float(v["council_tax_pa"])) == ("B", "advert", 799.72)
    v = view(db, ranged)
    assert (v["council_tax_band"], v["council_tax_source"], v["council_tax_possible"], v["council_tax_pa"]) == (None, None, "D-E", None)
    assert view(db, nothing) == {"council_tax_band": None, "council_tax_source": None, "council_tax_possible": None,
                                 "council_tax_pa": None, "council_tax_pcm": None}


@pytest.mark.integration
def test_a_borough_without_a_rate_has_a_band_but_no_charge(db: Database) -> None:
    pid = home(db, "1", "1 A Road", "SW1A 1AA", description="Council Tax Band D", borough="Gotham")
    v = view(db, pid)
    assert v["council_tax_band"] == "D" and v["council_tax_pa"] is None


@pytest.mark.integration
def test_the_agent_schema_documents_the_council_tax_columns(db: Database) -> None:
    from app.rag.schema import SchemaContext

    home(db, "1", "1 A Road", "SW1A 1AA", description="Council Tax Band D")
    text = SchemaContext(db).text()
    assert "council_tax_band" in text and "council_tax_pcm" in text and "VOA" in text


# ── filtering and sorting by council tax ────────────────────────────────────────────────────────────────────────

@pytest.fixture
def client(settings: Settings, db: Database) -> Iterator[TestClient]:
    with TestClient(create_app(settings)) as c:
        yield c


def priced_homes(db: Database) -> dict[str, int]:
    """Wandsworth homes: band B (800 a year, 67 a month) at 2,000, band E (1,257, 105) at 1,950, and one with no band at 1,900."""
    ids = {}
    for name, rent, text in (("b", "2000", "Council Tax Band B"), ("e", "1950", "Council Tax Band E"), ("none", "1900", None)):
        item = raw(name, rent=rent, address=f"{name} Road")
        item.description = text
        _, pid = listings.insert_new(db, item)
        db.execute("UPDATE properties SET borough = 'Wandsworth' WHERE id = %s", (pid,))
        ids[name] = pid
    return ids


@pytest.mark.integration
def test_filter_by_band_and_by_cost(client: TestClient, db: Database) -> None:
    ids = priced_homes(db)

    def found(**params: Any) -> set[int]:
        res = client.get("/api/properties", params=params)
        assert res.status_code == 200
        return {r["id"] for r in res.json()["rows"]}

    assert found() == set(ids.values())
    assert found(band="any") == {ids["b"], ids["e"]} and found(band=["Any", "B"]) == {ids["b"], ids["e"]}      # any: some band, whichever
    assert found(band="B") == {ids["b"]} and found(band=["b", "E"]) == {ids["b"], ids["e"]}          # unknown bands are hidden
    assert found(max_tax=70) == {ids["b"]} and found(max_tax=200) == {ids["b"], ids["e"]}
    assert found(max_total=2100) == {ids["b"], ids["e"], ids["none"]}                               # 2,067 / 2,055 / 1,900
    assert found(max_total=2060) == {ids["e"], ids["none"]}                                         # B is 2,067; the unknown is judged on rent
    assert found(max_total=1950) == {ids["none"]}
    assert found(band="E", max_total=2060) == {ids["e"]}
    assert client.get("/api/properties", params={"band": "Z"}).status_code == 400


@pytest.mark.integration
def test_sort_by_council_tax_and_by_rent_plus_tax(client: TestClient, db: Database) -> None:
    ids = priced_homes(db)

    def order(sort: str, direction: str = "asc") -> list[int]:
        return [r["id"] for r in client.get("/api/properties", params={"sort": sort, "order": direction}).json()["rows"]]

    assert order("tax") == [ids["b"], ids["e"], ids["none"]]                      # the unknown goes last either way
    assert order("tax", "desc") == [ids["e"], ids["b"], ids["none"]]
    assert order("total") == [ids["none"], ids["e"], ids["b"]]                    # 1,900, 2,055, 2,067


@pytest.mark.integration
def test_the_map_filters_and_carries_the_cost(client: TestClient, db: Database) -> None:
    ids = priced_homes(db)
    points = client.get("/api/properties/map", params={"band": "E"}).json()["points"]
    assert [p["id"] for p in points] == [ids["e"]]
    assert points[0]["council_tax_band"] == "E" and points[0]["council_tax_pcm"] == 104.73
    assert {p["id"] for p in client.get("/api/properties/map", params={"max_tax": 70}).json()["points"]} == {ids["b"]}


@pytest.mark.integration
def test_any_means_the_home_states_some_value_not_no_filter(client: TestClient, db: Database) -> None:
    ids = {}
    for name, furnished, text in (("f", "Furnished", "Pets allowed."), ("u", "Unfurnished", "A garden flat."), ("n", None, "A flat.")):
        item = raw(name, address=f"{name} Road")
        item.furnished, item.description = furnished, text
        ids[name] = listings.insert_new(db, item)[1]

    def found(**params: Any) -> set[int]:
        res = client.get("/api/properties", params=params)
        assert res.status_code == 200
        return {r["id"] for r in res.json()["rows"]}

    assert found() == set(ids.values())
    assert found(furnish="any") == {ids["f"], ids["u"]}                    # states a furnishing, whichever
    assert found(has="any") == {ids["f"], ids["u"]}                        # mentions at least one feature (pets / garden)
    assert found(furnish="any", has="pets") == {ids["f"]}


# ── the borough, so the charge does not wait ────────────────────────────────────────────────────────────────────

def one_advert(settings: Settings, db: Database) -> Any:
    areas.upsert(db, "SW11", "Battersea", True)
    return runtime(settings, db, FakePortal([portal_listing("1")]))


async def fetch_details(rt: Any, db: Database) -> tuple[dict[str, Any], str | None]:
    await tasks.scrape_source(rt, "openrent")
    stats = await tasks.details_source(rt, "openrent")
    row = db.fetch_one("SELECT borough FROM properties")
    assert row is not None
    return stats, row["borough"]


@pytest.mark.integration
async def test_a_cached_postcode_gives_its_borough_as_soon_as_the_details_arrive(settings: Settings, db: Database,
                                                                                monkeypatch: pytest.MonkeyPatch) -> None:
    db.execute("INSERT INTO postcode_geo (postcode, lat, lon, borough) VALUES ('SW11 7FD', 51.47, -0.17, 'Wandsworth')")

    async def no_network(client: httpx.AsyncClient, pcs: list[str]) -> dict[str, dict]:
        raise AssertionError("a cached postcode must not be looked up again")

    monkeypatch.setattr(postcodes, "lookup_postcodes", no_network)
    stats, borough = await fetch_details(one_advert(settings, db), db)
    assert borough == "Wandsworth" and stats["boroughs_filled"] == 1


@pytest.mark.integration
async def test_a_new_postcode_is_looked_up_straight_away(settings: Settings, db: Database, monkeypatch: pytest.MonkeyPatch) -> None:
    async def found(client: httpx.AsyncClient, pcs: list[str]) -> dict[str, dict]:
        return {pc: {"latitude": 51.47, "longitude": -0.17, "admin_district": "Wandsworth"} for pc in pcs}

    monkeypatch.setattr(postcodes, "lookup_postcodes", found)
    stats, borough = await fetch_details(one_advert(settings, db), db)
    assert borough == "Wandsworth" and stats["fetched"] == 1


@pytest.mark.integration
async def test_a_failed_borough_lookup_does_not_fail_the_details_job(settings: Settings, db: Database,
                                                                     monkeypatch: pytest.MonkeyPatch) -> None:
    async def down(client: httpx.AsyncClient, pcs: list[str]) -> dict[str, dict]:
        raise httpx.ConnectError("offline")

    monkeypatch.setattr(postcodes, "lookup_postcodes", down)
    stats, borough = await fetch_details(one_advert(settings, db), db)
    assert borough is None and stats["fetched"] == 1 and stats["boroughs_filled"] == 0
