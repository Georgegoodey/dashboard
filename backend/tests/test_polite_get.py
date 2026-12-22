"""The shared page fetcher: what it retries, and what it gives up on at once."""
from collections.abc import Iterator, Sequence

import httpx
import pytest
from tenacity import wait_none

from app.sources import http
from app.sources.base import Blocked, NotFound, Throttle


@pytest.fixture(autouse=True)
def no_backoff(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(http, "wait_exponential", lambda **_: wait_none())


async def fetch(answers: Sequence[httpx.Response | Exception]) -> tuple[httpx.Response, int]:
    """The page, and how many requests it took."""
    left: Iterator[httpx.Response | Exception] = iter(answers)
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        answer = next(left)
        if isinstance(answer, Exception):
            raise answer
        return answer

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        page = await http.polite_get(client, Throttle(0, 0), "https://portal.test/x", site="Portal", referer="https://portal.test/")
    return page, calls


async def test_a_server_error_or_dropped_connection_is_tried_again() -> None:
    page, calls = await fetch([httpx.Response(503), httpx.ConnectError("reset"), httpx.Response(200, text="ok")])
    assert page.text == "ok" and calls == 3


async def test_it_gives_up_after_four_tries() -> None:
    with pytest.raises(httpx.ReadTimeout):
        await fetch([*[httpx.ReadTimeout("slow")] * 4, httpx.Response(200)])


async def test_a_portal_that_stays_broken_is_an_error_the_jobs_understand() -> None:
    """The jobs catch httpx.HTTPError, so one broken area or advert must not end the run."""
    with pytest.raises(httpx.HTTPError):
        await fetch([httpx.Response(503)] * 4)


@pytest.mark.parametrize(("answer", "error"), [
    (httpx.Response(403), Blocked), (httpx.Response(429), Blocked), (httpx.Response(200, text="<title>Just a moment...</title>"), Blocked),
    (httpx.Response(404), NotFound), (httpx.Response(410), NotFound)])
async def test_a_refusal_or_a_missing_page_is_never_retried(answer: httpx.Response, error: type[Exception]) -> None:
    with pytest.raises(error):                       # a second request would raise StopIteration instead
        await fetch([answer])
