"""D-29 defaults, IA-04 timeout caps, IA-01 fail-closed token."""

import pytest
from pydantic import ValidationError

from app.config import Settings, get_settings
from tests.conftest import TEST_TOKEN


@pytest.fixture
def clean_env(monkeypatch):
    for name in (
        "OLLAMA_BASE_URL",
        "OLLAMA_MODEL",
        "OLLAMA_READ_TIMEOUT",
        "OLLAMA_CONNECT_TIMEOUT",
        "AI_DRAFT_TIMEOUT",
    ):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("AI_SERVICE_TOKEN", TEST_TOKEN)
    return monkeypatch


def test_d29_settings_defaults(clean_env):
    settings = Settings()

    assert settings.ollama_base_url == "http://host.docker.internal:11434"
    assert settings.ollama_model == "ministral-3:3b"  # D-64
    assert settings.ollama_connect_timeout == 2.0
    assert settings.ollama_health_timeout == 2.0
    # Raised from 60 s after the real qwen2.5:7b run of T-33 (97 s cold, 47 s warm).
    assert settings.ollama_read_timeout == 120.0
    assert settings.ai_draft_timeout == 120.0
    assert settings.ai_service_token.get_secret_value() == TEST_TOKEN


def test_d29_settings_read_from_environment(clean_env):
    clean_env.setenv("OLLAMA_READ_TIMEOUT", "150")
    clean_env.setenv("AI_DRAFT_TIMEOUT", "180")
    clean_env.setenv("OLLAMA_MODEL", "llama3.2:3b")
    clean_env.setenv("OLLAMA_BASE_URL", "http://localhost:11434")

    settings = Settings()

    assert settings.ollama_read_timeout == 150.0
    assert settings.ai_draft_timeout == 180.0
    assert settings.ollama_model == "llama3.2:3b"
    assert settings.ollama_base_url == "http://localhost:11434"


def test_d29_get_settings_is_cached(clean_env):
    get_settings.cache_clear()
    try:
        assert get_settings() is get_settings()
    finally:
        get_settings.cache_clear()


@pytest.mark.parametrize("field", ["ollama_connect_timeout", "ollama_health_timeout"])
@pytest.mark.parametrize("value", [0, -1, 2.5, 10])
def test_ia04_connect_timeout_capped_at_2s(field, value):
    with pytest.raises(ValidationError):
        Settings(ai_service_token=TEST_TOKEN, **{field: value})


def test_ia04_read_timeout_must_be_positive():
    with pytest.raises(ValidationError):
        Settings(ai_service_token=TEST_TOKEN, ollama_read_timeout=0)


@pytest.mark.parametrize("token", [None, "", "short-token"])
def test_ia01_settings_reject_missing_or_short_token(monkeypatch, token):
    monkeypatch.delenv("AI_SERVICE_TOKEN", raising=False)
    if token is not None:
        monkeypatch.setenv("AI_SERVICE_TOKEN", token)

    with pytest.raises(ValidationError):
        Settings()


@pytest.mark.parametrize("name", ["small", "medium", "large-v3-turbo"])
def test_d62_whisper_model_read_from_environment(clean_env, name):
    clean_env.setenv("WHISPER_MODEL", name)

    assert Settings().whisper_model == name


@pytest.mark.parametrize("name", ["large", "tiny", "Small", "../small", ""])
def test_d62_unknown_whisper_model_is_refused_at_startup(clean_env, name):
    clean_env.setenv("WHISPER_MODEL", name)

    with pytest.raises(ValidationError):
        Settings()


def test_d62_default_whisper_model_is_large_v3_turbo(clean_env):
    clean_env.delenv("WHISPER_MODEL", raising=False)

    # Lowest WER with p95 ratio 0.86 <= 1.5 on the CPU (make eval-dictation, 6 Dec 2026).
    assert Settings().whisper_model == "large-v3-turbo"
