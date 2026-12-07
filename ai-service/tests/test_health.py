"""IA-04 / D-29: `/health` reports Ollama status and never fails because Ollama is down."""

import asyncio
import socket
import time

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from tests.conftest import PS_GPU, TAGS, TEST_TOKEN

# Dictation fields of `/health` on a CPU host with no model downloaded (T-51).
WHISPER_CPU = {
    "whisper_model": "faster-whisper-large-v3-turbo",
    "whisper_status": "missing",
    "whisper_device": "cpu",
    "whisper_compute_type": "int8",
}


def test_ia04_health_reports_ollama_up(client, ollama_mock):
    ollama_mock.get("/api/tags").respond(200, json=TAGS)
    ollama_mock.get("/api/ps").respond(200, json=PS_GPU)

    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "ollama": "up",
        "model": "ministral-3:3b",
        "ollama_processor": "gpu",
        **WHISPER_CPU,
    }


def test_ia04_health_ollama_unreachable_returns_200_down(client, ollama_mock):
    ollama_mock.get("/api/tags").mock(side_effect=httpx.ConnectError("refused"))
    ollama_mock.get("/api/ps").mock(side_effect=httpx.ConnectError("refused"))

    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "ollama": "down",
        "model": "ministral-3:3b",
        "ollama_processor": "unavailable",
        **WHISPER_CPU,
    }


def test_ia04_health_ollama_timeout_returns_200_down(client, ollama_mock):
    ollama_mock.get("/api/tags").mock(side_effect=httpx.ReadTimeout("slow"))
    ollama_mock.get("/api/ps").mock(side_effect=httpx.ReadTimeout("slow"))

    response = client.get("/health")

    assert response.status_code == 200
    assert response.json()["ollama"] == "down"


def test_ia04_health_ollama_error_status_returns_200_down(client, ollama_mock):
    ollama_mock.get("/api/tags").respond(500, text="boom")
    ollama_mock.get("/api/ps").respond(500, text="boom")

    response = client.get("/health")

    assert response.status_code == 200
    assert response.json()["ollama"] == "down"


def test_ia04_health_ollama_garbage_body_returns_200_down(client, ollama_mock):
    ollama_mock.get("/api/tags").respond(200, text="not json")
    ollama_mock.get("/api/ps").respond(200, text="not json")

    assert client.get("/health").json()["ollama"] == "down"


def test_ia04_health_hung_ollama_answers_down_under_3s(client, ollama_mock):
    async def hang(_request):
        await asyncio.sleep(10)
        return httpx.Response(200, json=TAGS)

    ollama_mock.get("/api/tags").mock(side_effect=hang)
    ollama_mock.get("/api/ps").mock(side_effect=hang)

    started = time.perf_counter()
    response = client.get("/health")
    elapsed = time.perf_counter() - started

    assert response.status_code == 200
    assert response.json()["ollama"] == "down"
    assert elapsed < 3.0


def _closed_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def test_ia04_health_real_unreachable_port_answers_under_3s():
    settings = Settings(
        ai_service_token=TEST_TOKEN,
        ollama_base_url=f"http://127.0.0.1:{_closed_port()}",
    )
    with TestClient(create_app(settings)) as client:
        started = time.perf_counter()
        response = client.get("/health")
        elapsed = time.perf_counter() - started

    assert response.status_code == 200
    assert response.json()["ollama"] == "down"
    assert elapsed < 3.0
