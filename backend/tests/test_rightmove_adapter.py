"""The Rightmove adapter against a fake site: finding an area, walking the result pages, and fetching an advert.

The parsing itself is tested in test_parsers.py; here the saved search results are served back page by page.
"""
import json
from collections.abc import Callable
from decimal import Decimal
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs

import httpx
import pytest

from app.sources import rightmove as rm
from app.sources.base import Blocked, RawListing, SearchFilters, Throttle

FIX = Path(__file__).parent / "fixtures"
SAVED: dict[str, Any] = json.loads((FIX / "rightmove_search_items.json").read_text(encoding="utf-8"))
Handler = Callable[[httpx.Request], httpx.Response]


def source(max_pages: int = rm.MAX_PAGES) -> rm.Rightmove:
    return rm.Rightmove(throttle=Throttle(min_delay=0, jitter=0), max_pages=max_pages)


def client(handler: Handler) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


def query(request: httpx.Request) -> dict[str, str]:
    return {k: v[0] for k, v in parse_qs(request.url.query.decode()).items()}


def search_page(props: list[dict[str, Any]], offsets: list[int], count: int = 50) -> str:
    data = {"props": {"pageProps": {"searchResults": {
        "properties": props, "resultCount": str(count), "pagination": {"options": [{"value": str(o)} for o in offsets]}}}}}
    return f'<html><script id="__NEXT_DATA__" type="application/json">{json.dumps(data)}</script></html>'


def detail_page(pd: dict[str, Any]) -> str:
    """An advert page: the page model holds a flattened array in which numbers are references to other slots."""
    slots: list[Any] = []

    def put(value: Any) -> int:
        at = len(slots)
        slots.append(None)
        slots[at] = {k: put(v) for k, v in value.items()} if isinstance(value, dict) else \
            [put(v) for v in value] if isinstance(value, list) else value
        return at

    put({"propertyData": pd})
    return f"<script>window.__PAGE_MODEL = {json.dumps({'data': json.dumps(slots)})};</script>"


def home(pid: int) -> dict[str, Any]:
    return {**SAVED["properties"][0], "id": pid}


# ── finding an area ─────────────────────────────────────────────────────────────────────────────────────────────

async def test_an_outcode_is_resolved_to_rightmoves_own_id() -> None:
    asked: list[dict[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(query(request))
        return httpx.Response(200, json={"matches": [
            {"type": "STATION", "id": 1, "displayName": "SW11"},          # not an outcode, though the name matches
            {"type": "OUTCODE", "id": 2, "displayName": "SW1"},           # a different outcode
            {"type": "OUTCODE", "id": 2503, "displayName": "sw11"}]})

    async with client(handler) as c:
        assert await source().resolve_area(c, "SW11") == "OUTCODE^2503"
    assert asked == [{"query": "SW11", "limit": "5"}]


async def test_an_outcode_rightmove_does_not_know_is_none() -> None:
    async with client(lambda r: httpx.Response(200, json={"matches": [{"type": "OUTCODE", "id": 2, "displayName": "SW1"}]})) as c:
        assert await source().resolve_area(c, "ZZ99") is None
    async with client(lambda r: httpx.Response(200, json={})) as c:
        assert await source().resolve_area(c, "ZZ99") is None


# ── searching ───────────────────────────────────────────────────────────────────────────────────────────────────

async def test_search_walks_every_page_and_lists_a_repeated_home_once() -> None:
    pages = {0: [home(1), home(2)], 24: [home(2), home(3)], 48: [home(4)]}        # 2 moved to the next page while we were reading
    asked: list[dict[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(query(request))
        return httpx.Response(200, text=search_page(pages[int(query(request)["index"])], [0, 24, 48]))

    async with client(handler) as c:
        found = [i async for i in source().search(c, "OUTCODE^2503", SearchFilters(min_bedrooms=1, max_bedrooms=3, max_rent=2500))]
    assert [i.source_listing_id for i in found] == ["1", "2", "3", "4"]
    assert [a["index"] for a in asked] == ["0", "24", "48"]
    for a in asked:                                                              # every page carries the area and the filters
        assert a["locationIdentifier"] == "OUTCODE^2503" and a["channel"] == "RENT"
        assert (a["minBedrooms"], a["maxBedrooms"], a["maxPrice"]) == ("1", "3", "2500")


async def test_search_reads_the_saved_results() -> None:
    async with client(lambda r: httpx.Response(200, text=search_page(SAVED["properties"], [0]))) as c:
        found = [i async for i in source().search(c, "OUTCODE^2503")]
    assert [i.source_listing_id for i in found] == [str(p["id"]) for p in SAVED["properties"]]
    assert all(i.source == "rightmove" and i.rent_pcm and not i.has_detail for i in found)


async def test_search_stops_at_the_page_limit() -> None:
    asked: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(query(request)["index"])
        return httpx.Response(200, text=search_page([home(len(asked))], SAVED["offsets"]))

    async with client(handler) as c:
        found = [i async for i in source(max_pages=2).search(c, "OUTCODE^2503")]
    assert len(SAVED["offsets"]) > 2 and asked == ["0", "24"] and len(found) == 2


async def test_an_area_with_no_homes_is_one_empty_page() -> None:
    asked: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(request)
        return httpx.Response(200, text=search_page([], [], count=0))

    async with client(handler) as c:
        assert [i async for i in source().search(c, "OUTCODE^1")] == []
    assert len(asked) == 1


async def test_a_page_without_data_partway_keeps_what_came_before_and_says_blocked() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        first = query(request)["index"] == "0"
        return httpx.Response(200, text=search_page([home(1)], [0, 24]) if first else "<html>new layout</html>")

    found: list[RawListing] = []
    async with client(handler) as c:
        with pytest.raises(Blocked, match="no embedded data"):
            async for item in source().search(c, "OUTCODE^2503"):
                found.append(item)
    assert [i.source_listing_id for i in found] == ["1"]


# ── one advert ──────────────────────────────────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("name", ["rightmove_detail_94317639.json", "rightmove_detail_94362501.json"])
async def test_an_advert_page_fills_in_the_listing(name: str) -> None:
    pd = json.loads((FIX / name).read_text(encoding="utf-8"))
    listing = RawListing(source="rightmove", source_listing_id=str(pd["id"]), url=f"{rm.BASE}/properties/{pd['id']}", address="x")
    asked: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(str(request.url))
        return httpx.Response(200, text=detail_page(pd))

    async with client(handler) as c:
        done = await source().fetch_detail(c, listing)
    assert asked == [listing.url] and done is listing and done.has_detail
    assert done.postcode == f"{pd['address']['outcode']} {pd['address']['incode']}" and done.bedrooms == pd["bedrooms"]
    assert done.key_features == pd["keyFeatures"] and done.headline == pd["keyFeatures"][0]


def test_an_advert_keeps_what_the_search_said_when_the_page_leaves_it_out() -> None:
    listing = RawListing(source="rightmove", source_listing_id="1", url="u", address="1 Road", outcode="SW11", lat=51.4, lon=-0.1,
                         bedrooms=2, property_type="Flat", agent_name="Agent", description="From the search", rent_pcm=Decimal(2000))
    done = rm.apply_detail(listing, {"lettings": {"deposit": 0}})
    assert done.has_detail and done.deposit is None                              # a deposit of 0 means it was not stated
    assert (done.address, done.outcode, done.postcode, done.lat, done.lon) == ("1 Road", "SW11", None, 51.4, -0.1)
    assert (done.bedrooms, done.property_type, done.agent_name, done.description) == (2, "Flat", "Agent", "From the search")


# ── decoding ────────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_page_model_survives_braces_and_quotes_inside_strings() -> None:
    pd = {"id": "1", "text": 'a "quoted" } brace { and a \\ backslash'}
    assert rm.parse_detail(detail_page(pd)) == pd


@pytest.mark.parametrize("html", ["", "window.__PAGE_MODEL", "window.__PAGE_MODEL = {never closed", 'window.__PAGE_MODEL = {"other": 1}',
                                  'window.__PAGE_MODEL = {"data": "[[1], 2]"}'])
def test_a_page_with_no_usable_model_is_none(html: str) -> None:
    assert rm.parse_detail(html) is None


def test_the_decoder_handles_typed_values_missing_references_and_loops() -> None:
    # slot 0 refers to a date, to nothing (-1), to an empty set, and to itself
    out = rm.unflatten([{"when": 1, "gone": -1, "empty": 2, "self": 0}, ["Date", "2026-10-20"], ["Set"]])
    assert out["when"] == "2026-10-20" and out["gone"] is None and out["empty"] is None and out["self"] is out


def test_result_counts_that_are_not_numbers_are_ignored() -> None:
    assert rm.search_page_info({"a": [{"resultCount": "1,050"}]}) == ([], None, [])
    assert rm.search_page_info({"resultCount": "12", "pagination": {"options": [{"value": "0"}, {"value": "next"}]}}) == ([], 12, [0])
