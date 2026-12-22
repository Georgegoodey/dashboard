"""Choosing the chat model, and what /health says about it. No model is contacted."""
import io
import json
import urllib.request
from typing import Any

import pytest

from app.agents.agent import ThinkFilter, _text
from app.agents.llm import get_llm
from app.api.health import llm_status
from app.core.config import Settings


def settings(**kw: Any) -> Settings:
    return Settings(**{"llm_provider": "ollama", "llm_model": "qwen3:8b", "llm_base_url": "http://ollama.test:11434/", "anthropic_api_key": "", **kw})


def pulled(monkeypatch: pytest.MonkeyPatch, *names: str) -> list[str]:
    """Pretend Ollama is running with these models. Returns the addresses that get asked."""
    asked: list[str] = []

    def urlopen(url: str, timeout: float) -> io.BytesIO:
        asked.append(url)
        return io.BytesIO(json.dumps({"models": [{"name": n} for n in names]}).encode())

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    return asked


def test_ollama_gets_the_configured_model_address_and_context() -> None:
    llm = get_llm(settings(llm_num_ctx=4096))
    assert type(llm).__name__ == "ChatOllama"
    assert (llm.model, llm.base_url, llm.num_ctx, llm.temperature, llm.reasoning) == ("qwen3:8b", "http://ollama.test:11434/", 4096, 0, False)


def test_anthropic_gets_the_configured_model_and_key() -> None:
    llm = get_llm(settings(llm_provider="Anthropic", llm_model="some-model", anthropic_api_key="test-key"))        # any case
    assert type(llm).__name__ == "ChatAnthropic" and llm.model == "some-model"
    assert llm.anthropic_api_key.get_secret_value() == "test-key" and "test-key" not in repr(llm)


def test_an_unknown_provider_is_refused_by_name() -> None:
    with pytest.raises(ValueError, match="Unknown LLM_PROVIDER 'other'"):
        get_llm(settings(llm_provider="other"))
    assert llm_status(settings(llm_provider="other")) == (False, "unknown LLM_PROVIDER 'other'")


def test_health_needs_a_key_for_anthropic() -> None:
    assert llm_status(settings(llm_provider="anthropic")) == (False, "ANTHROPIC_API_KEY is not set")
    assert llm_status(settings(llm_provider="anthropic", anthropic_api_key="k")) == (True, "")


def test_health_finds_a_pulled_ollama_model(monkeypatch: pytest.MonkeyPatch) -> None:
    asked = pulled(monkeypatch, "qwen3:8b", "llama3:latest")
    assert llm_status(settings()) == (True, "")
    assert asked == ["http://ollama.test:11434/api/tags"]                         # the trailing slash is not doubled
    assert llm_status(settings(llm_model="llama3")) == (True, "")                 # no tag means :latest
    assert llm_status(settings(llm_model="qwen3")) == (False, "model 'qwen3' is not pulled (run: ollama pull qwen3)")
    assert llm_status(settings(llm_model="llama3:70b"))[0] is False


def test_thinking_is_dropped_however_the_tags_are_split() -> None:
    text = "Hello <think>secret</think>there <b> 1 < 2"
    for size in (1, 2, 3, 7, len(text)):
        think = ThinkFilter()
        out = "".join(think.feed(text[i:i + size]) for i in range(0, len(text), size)) + think.flush()
        assert out == "Hello there <b> 1 < 2", size


def test_an_unfinished_thought_is_never_shown() -> None:
    think = ThinkFilter()
    assert think.feed("Answer<think>still going") + think.flush() == "Answer"
    assert think.feed("</think>done <thi") + think.flush() == "done <thi"         # a tag that never came is ordinary text


def test_message_content_can_be_text_or_blocks() -> None:
    assert _text("plain") == "plain"
    assert _text([{"type": "text", "text": "a"}, {"type": "tool_use", "name": "x"}, "odd", {"type": "text", "text": "b"}]) == "ab"
