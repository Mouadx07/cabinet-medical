import os

# Test-only values, set before `app.main` is imported (it builds the app from the environment).
TEST_TOKEN = "test-service-token-0123456789abcdef"  # noqa: S105 - fictitious test value
OLLAMA_URL = "http://ollama.test:11434"
os.environ["AI_SERVICE_TOKEN"] = TEST_TOKEN
os.environ["OLLAMA_BASE_URL"] = OLLAMA_URL

import pytest  # noqa: E402
import respx  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402

TAGS = {
    "models": [
        {"name": "qwen2.5:7b", "model": "qwen2.5:7b", "digest": "845dbda0ea48ed749caafd9e6037"},
        {"name": "llama3.2:3b", "model": "llama3.2:3b", "digest": "a80c4f17acd55265feec403c7aef"},
    ]
}


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
def settings() -> Settings:
    return Settings(ai_service_token=TEST_TOKEN, ollama_base_url=OLLAMA_URL)


@pytest.fixture
def app(settings: Settings) -> FastAPI:
    return create_app(settings)


@pytest.fixture
def client(app: FastAPI):
    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client


@pytest.fixture
def ollama_mock():
    with respx.mock(base_url=OLLAMA_URL, assert_all_called=False) as router:
        yield router


@pytest.fixture
def auth() -> dict[str, str]:
    return {"X-Service-Token": TEST_TOKEN}
