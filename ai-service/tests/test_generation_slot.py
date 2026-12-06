"""One generation at a time on the local model (IA-04, D-61).

On a CPU-only host Ollama runs one generation at a time: a second request queued behind the
first spent its whole deadline waiting and ended as `ai_timeout`. The service now answers a
request that arrives while another generation runs with `ai_busy` at once.
"""

import asyncio
import time

import httpx
import pytest

from app.ollama import OllamaClient
from tests.conftest import TAGS
from tests.test_patient_summary import BODY as SUMMARY_BODY
from tests.test_patient_summary import SUMMARY
from tests.test_soap_draft import BODY as SOAP_BODY
from tests.test_soap_draft import DRAFT, error, reply

SOAP_URL = "/v1/soap-draft"
SUMMARY_URL = "/v1/patient-summary"


@pytest.fixture
async def service(app, settings):
    """The app over ASGI, so two requests can run at once (TestClient serialises them)."""
    app.state.ollama = OllamaClient(settings)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://ai-service") as client:
        yield client
    await app.state.ollama.aclose()


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("first_url", "first_body", "second_url", "second_body"),
    [
        (SOAP_URL, SOAP_BODY, SUMMARY_URL, SUMMARY_BODY),
        (SUMMARY_URL, SUMMARY_BODY, SOAP_URL, SOAP_BODY),
        (SOAP_URL, SOAP_BODY, SOAP_URL, SOAP_BODY),
    ],
)
async def test_ia04_second_generation_while_one_runs_returns_ai_busy_at_once(
    service, ollama_mock, auth, first_url, first_body, second_url, second_body
):
    started, release = asyncio.Event(), asyncio.Event()
    first_answer = DRAFT if first_url == SOAP_URL else SUMMARY
    calls = 0

    async def slow_chat(_: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        started.set()
        await release.wait()
        return reply(first_answer)

    ollama_mock.get("/api/tags").respond(200, json=TAGS)
    ollama_mock.post("/api/chat").mock(side_effect=slow_chat)

    first = asyncio.create_task(service.post(first_url, json=first_body, headers=auth))
    await asyncio.wait_for(started.wait(), timeout=5)

    began = time.perf_counter()
    try:
        # Bounded: before the fix the second request queued behind the first for good.
        second = await asyncio.wait_for(
            service.post(second_url, json=second_body, headers=auth), timeout=2
        )
    finally:
        release.set()

    assert second.status_code == 503
    assert second.json() == error("ai_busy")
    assert time.perf_counter() - began < 1  # at once, not after the first one
    assert calls == 1  # never queued behind the first in Ollama
    assert (await asyncio.wait_for(first, timeout=5)).status_code == 200


@pytest.mark.anyio
async def test_ia04_slot_is_free_again_after_a_generation(service, ollama_mock, auth):
    ollama_mock.get("/api/tags").respond(200, json=TAGS)
    ollama_mock.post("/api/chat").mock(return_value=reply(DRAFT))

    assert (await service.post(SOAP_URL, json=SOAP_BODY, headers=auth)).status_code == 200
    assert (await service.post(SOAP_URL, json=SOAP_BODY, headers=auth)).status_code == 200


@pytest.mark.anyio
async def test_ia04_slot_is_free_again_after_a_failure(service, ollama_mock, auth):
    ollama_mock.get("/api/tags").respond(200, json=TAGS)
    ollama_mock.post("/api/chat").mock(side_effect=[httpx.ConnectError("refused"), reply(DRAFT)])

    down = await service.post(SOAP_URL, json=SOAP_BODY, headers=auth)
    assert down.json() == error("ai_unavailable")
    assert (await service.post(SOAP_URL, json=SOAP_BODY, headers=auth)).status_code == 200


@pytest.mark.anyio
async def test_ia04_slot_is_free_again_after_the_caller_goes_away(service, ollama_mock, auth):
    started = asyncio.Event()

    async def chat(_: httpx.Request) -> httpx.Response:
        if started.is_set():
            return reply(DRAFT)
        started.set()
        await asyncio.sleep(30)
        raise AssertionError("the request should have been cancelled")

    ollama_mock.get("/api/tags").respond(200, json=TAGS)
    ollama_mock.post("/api/chat").mock(side_effect=chat)

    first = asyncio.create_task(service.post(SOAP_URL, json=SOAP_BODY, headers=auth))
    await asyncio.wait_for(started.wait(), timeout=5)
    first.cancel()
    with pytest.raises(asyncio.CancelledError):
        await first

    assert (await service.post(SOAP_URL, json=SOAP_BODY, headers=auth)).status_code == 200
