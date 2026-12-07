"""Ollama client: D-29 timeouts, IA-04 controlled failures, IA-07 call metadata."""

import json

import httpx
import pytest

from app.config import Settings
from app.ollama import (
    ChatResult,
    OllamaClient,
    OllamaError,
    OllamaFailure,
    OllamaTimeout,
    OllamaUnavailable,
)
from tests.conftest import OLLAMA_URL, TAGS, TEST_TOKEN

pytestmark = pytest.mark.anyio

MESSAGES = [{"role": "user", "content": "notes"}]
CHAT_OK = {
    "model": "ministral-3:3b",
    "message": {"role": "assistant", "content": '{"subjectif": "x"}'},
    "prompt_eval_count": 42,
    "eval_count": 17,
    "done": True,
}


@pytest.fixture
async def ollama(settings):
    client = OllamaClient(settings)
    yield client
    await client.aclose()


async def test_d29_client_timeouts_connect_2s_read_configured():
    settings = Settings(
        ai_service_token=TEST_TOKEN,
        ollama_base_url=OLLAMA_URL,
        ollama_read_timeout=90,
    )
    client = OllamaClient(settings)
    try:
        assert client.timeout.connect == 2.0
        assert client.timeout.read == 90.0
        assert str(client._http.base_url).rstrip("/") == OLLAMA_URL
    finally:
        await client.aclose()


async def test_d29_chat_sends_configured_model_stream_false_and_format(ollama, ollama_mock):
    route = ollama_mock.post("/api/chat").respond(200, json=CHAT_OK)
    ollama_mock.get("/api/tags").respond(200, json=TAGS)
    schema = {"type": "object"}

    await ollama.chat(MESSAGES, format=schema, prompt_version="soap_v1")

    sent = json.loads(route.calls.last.request.content)
    assert sent == {
        "model": "ministral-3:3b",
        "messages": MESSAGES,
        "stream": False,
        "think": False,
        "format": schema,
    }


async def test_ia06_chat_disables_thinking_for_every_call(ollama, ollama_mock):
    """D-64: thinking models (qwen3.5) must not spend the deadline on a reasoning trace."""
    route = ollama_mock.post("/api/chat").respond(200, json=CHAT_OK)
    ollama_mock.get("/api/tags").respond(200, json=TAGS)

    await ollama.chat(MESSAGES)
    await ollama.chat(MESSAGES, format="json", options={"temperature": 0})

    assert [json.loads(call.request.content)["think"] for call in route.calls] == [False, False]


async def test_d29_chat_without_format_omits_it(ollama, ollama_mock):
    route = ollama_mock.post("/api/chat").respond(200, json=CHAT_OK)
    ollama_mock.get("/api/tags").respond(200, json=TAGS)

    await ollama.chat(MESSAGES)

    assert "format" not in json.loads(route.calls.last.request.content)


@pytest.mark.parametrize(
    "side_effect", [httpx.ConnectError("refused"), httpx.ConnectTimeout("no answer")]
)
async def test_ia04_chat_connect_error_raises_unavailable(ollama, ollama_mock, side_effect):
    ollama_mock.post("/api/chat").mock(side_effect=side_effect)

    with pytest.raises(OllamaUnavailable):
        await ollama.chat(MESSAGES)


async def test_ia04_chat_read_timeout_raises_timeout(ollama, ollama_mock):
    ollama_mock.post("/api/chat").mock(side_effect=httpx.ReadTimeout("slow"))

    with pytest.raises(OllamaTimeout):
        await ollama.chat(MESSAGES)


async def test_ia04_chat_other_transport_error_raises_ollama_error(ollama, ollama_mock):
    ollama_mock.post("/api/chat").mock(side_effect=httpx.RemoteProtocolError("cut"))

    with pytest.raises(OllamaError):
        await ollama.chat(MESSAGES)


@pytest.mark.parametrize("status", [400, 404, 500, 503])
async def test_ia04_chat_error_status_raises_ollama_error(ollama, ollama_mock, status):
    ollama_mock.post("/api/chat").respond(status, json={"error": "model not found"})

    with pytest.raises(OllamaError):
        await ollama.chat(MESSAGES)


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(200, text="not json"),
        httpx.Response(200, json={"done": True}),
        httpx.Response(200, json={"message": {"content": 12}}),
        httpx.Response(200, json=["list"]),
    ],
)
async def test_ia04_chat_invalid_json_raises_ollama_error(ollama, ollama_mock, response):
    ollama_mock.post("/api/chat").mock(return_value=response)

    with pytest.raises(OllamaError):
        await ollama.chat(MESSAGES)


async def test_ia04_all_failures_share_a_base_class():
    for failure in (OllamaUnavailable, OllamaTimeout, OllamaError):
        assert issubclass(failure, OllamaFailure)


async def test_ia07_chat_returns_model_version_tokens_and_duration(ollama, ollama_mock):
    ollama_mock.post("/api/chat").respond(200, json=CHAT_OK)
    tags = ollama_mock.get("/api/tags").respond(200, json=TAGS)

    result = await ollama.chat(MESSAGES, prompt_version="soap_v1")
    await ollama.chat(MESSAGES, prompt_version="soap_v1")

    assert isinstance(result, ChatResult)
    assert result.content == '{"subjectif": "x"}'
    assert result.model == "ministral-3:3b"
    assert result.model_version == "845dbda0ea48"
    assert result.prompt_tokens == 42
    assert result.completion_tokens == 17
    assert result.duration_ms >= 0
    assert tags.call_count == 1  # the version is cached after the first lookup


async def test_ia07_chat_tokens_none_when_ollama_omits_them(ollama, ollama_mock):
    body = {"model": "ministral-3:3b", "message": {"content": "{}"}, "eval_count": True}
    ollama_mock.post("/api/chat").respond(200, json=body)
    ollama_mock.get("/api/tags").respond(200, json=TAGS)

    result = await ollama.chat(MESSAGES)

    assert result.prompt_tokens is None
    assert result.completion_tokens is None


@pytest.mark.parametrize(
    "tags_response",
    [
        httpx.Response(200, json={"models": [{"name": "other:1b", "digest": "abc"}]}),
        httpx.Response(200, json={"models": "nope"}),
        httpx.Response(500),
    ],
)
async def test_ia07_model_version_none_when_model_missing_or_tags_unreachable(
    ollama, ollama_mock, tags_response
):
    ollama_mock.get("/api/tags").mock(return_value=tags_response)

    assert await ollama.model_version() is None


async def test_ia07_model_version_none_when_ollama_down(ollama, ollama_mock):
    ollama_mock.get("/api/tags").mock(side_effect=httpx.ConnectError("refused"))

    assert await ollama.model_version() is None


async def test_ia07_ping_caches_model_version(ollama, ollama_mock):
    tags = ollama_mock.get("/api/tags").respond(
        200, json={"models": [{"name": "ministral-3:3b", "digest": "sha256:0123456789abcdef"}]}
    )

    assert await ollama.ping() == "up"
    assert await ollama.model_version() == "0123456789ab"
    assert tags.call_count == 1
