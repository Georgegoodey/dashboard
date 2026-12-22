"""The TfL client against a fake API: what it asks for, how fast, and what it makes of each kind of answer."""
import asyncio
import time
from collections.abc import Callable
from datetime import datetime
from typing import Any
from urllib.parse import parse_qs, unquote

import httpx
import pytest

from app.commute import tfl
from app.commute.tfl import TflClient, Throttled, best_journey, parse_journey

WHEN = datetime(2026, 10, 20, 9, 5)
HOME, WORK = "51.47,-0.16", "51.51,-0.09"
ANSWER = {"journeys": [{"duration": 50, "legs": []}, {"duration": 31, "legs": [{"mode": {"name": "bus"}, "duration": 31}]}]}


async def ask(handler: Callable[[httpx.Request], httpx.Response], key: str | None = "k", arrive: bool = True) -> dict[str, Any] | None:
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        return await TflClient(key).journey(client, HOME, WORK, WHEN, arrive)


@pytest.mark.parametrize(("key", "arrive", "time_is"), [("secret", True, "Arriving"), (None, False, "Departing")])
async def test_the_request_says_where_when_and_which_end_the_time_is_for(key: str | None, arrive: bool, time_is: str) -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=ANSWER)

    found = await ask(handler, key, arrive)
    assert found is not None and found["duration_min"] == 31                      # the shortest of the two
    assert unquote(seen[0].url.path) == f"/Journey/JourneyResults/{HOME}/to/{WORK}"
    q = {k: v[0] for k, v in parse_qs(seen[0].url.query.decode()).items()}
    assert (q["date"], q["time"], q["timeIs"], q["journeyPreference"]) == ("20261020", "0905", time_is, "LeastTime")
    assert q.get("app_key") == key


@pytest.mark.parametrize("status", [420, 429])
async def test_being_told_to_slow_down_is_its_own_error(status: int) -> None:
    with pytest.raises(Throttled, match=f"HTTP {status}"):
        await ask(lambda r: httpx.Response(status))


async def test_no_route_is_none_but_a_server_error_is_raised() -> None:
    assert await ask(lambda r: httpx.Response(404, json={"message": "No journey found for your inputs."})) is None
    assert await ask(lambda r: httpx.Response(200, json={"journeys": []})) is None
    with pytest.raises(httpx.HTTPStatusError):
        await ask(lambda r: httpx.Response(500))


def test_a_key_makes_it_faster_and_an_empty_one_does_not() -> None:
    keyed, anonymous = TflClient("k"), TflClient("")
    assert (keyed.min_interval, anonymous.min_interval, anonymous.app_key) == (0.2, 1.0, None)
    assert keyed.concurrency > 1 and anonymous.concurrency == 1


async def test_requests_made_at_once_still_start_one_interval_apart() -> None:
    client = TflClient("k")
    client.min_interval = 0.05
    starts: list[float] = []

    def handler(request: httpx.Request) -> httpx.Response:
        starts.append(time.monotonic())
        return httpx.Response(200, json=ANSWER)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        await asyncio.gather(*(client.journey(http, HOME, WORK, WHEN, True) for _ in range(4)))
    assert len(starts) == 4 and starts[-1] - starts[0] >= 3 * 0.05 * 0.8          # Windows timers are coarse


def test_a_journey_with_gaps_is_still_read() -> None:
    found = parse_journey({"duration": "18", "legs": [
        {"mode": {"name": "walking"}, "duration": 5}, {"duration": 0, "instruction": {"summary": "Wait"}}, {"mode": {"name": "bus"}}]})
    assert (found["duration_min"], found["walk_min"], found["transfers"], found["fare_pence"]) == (18, 5, 1, None)
    assert found["summary"] == "Walking (5m) > Wait (0m) > Bus (0m)"
    walk = parse_journey({"duration": 9, "legs": [{"mode": {"name": "walking"}, "duration": 9}]})
    assert walk["transfers"] == 0                                                 # walking all the way is not -1 changes


def test_journeys_without_a_duration_are_skipped() -> None:
    best = best_journey({"journeys": [{"legs": []}, {"duration": 12, "legs": []}]})
    assert best is not None and best["duration_min"] == 12
    assert best_journey({"journeys": [{"legs": []}]}) is None and best_journey({}) is None


def test_the_next_weekday_defaults_to_today_in_london() -> None:
    today = datetime.now(tfl.ZoneInfo("Europe/London")).date()
    ahead = (tfl.next_weekday(today.weekday()) - today).days
    assert ahead in (6, 7)                                                        # 6 only if midnight passed between the two lines
