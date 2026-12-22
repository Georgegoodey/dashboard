"""Starting without a database, and recovering when it comes back."""
import asyncio

import pytest

from app import runtime as module
from app.core.config import Settings
from app.runtime import Runtime, get_runtime, set_runtime


def make(monkeypatch: pytest.MonkeyPatch, failures: int) -> tuple[Runtime, list[str]]:
    """A runtime whose first `failures` connections fail. Nothing real is contacted."""
    monkeypatch.setattr(module, "RETRY_SECONDS", 0)
    rt = Runtime(Settings(scheduler_enabled=False, llm_provider="ollama"))
    tries: list[str] = []

    async def connect() -> None:
        tries.append("connect")
        if len(tries) <= failures:
            raise OSError(f"refused {len(tries)}")
        rt.db_ok, rt.db_error = True, ""

    monkeypatch.setattr(rt, "_connect", connect)
    return rt, tries


async def test_a_missing_database_is_reported_and_retried_until_it_is_back(monkeypatch: pytest.MonkeyPatch) -> None:
    rt, tries = make(monkeypatch, failures=3)
    await rt.start()
    assert rt.db_ok is False and rt.db_error == "OSError: refused 1"              # started anyway, and says why
    async with asyncio.timeout(5):
        await asyncio.gather(*rt.scheduler._tasks)                                # the retry loop ends once it has connected
    assert rt.db_ok is True and len(tries) == 4 and rt.db_error == ""
    await rt.stop()


async def test_stopping_ends_the_retries(monkeypatch: pytest.MonkeyPatch) -> None:
    rt, tries = make(monkeypatch, failures=10**9)
    await rt.start()
    await asyncio.sleep(0.01)
    assert rt.db_error != "OSError: refused 1"                                    # the latest reason is the one shown
    await rt.stop()
    await asyncio.sleep(0.01)
    stopped_at = len(tries)
    await asyncio.sleep(0.02)
    assert len(tries) == stopped_at


def test_asking_for_the_runtime_before_the_app_has_started() -> None:
    set_runtime(None)
    with pytest.raises(RuntimeError, match="not running"):
        get_runtime()
