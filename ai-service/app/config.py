"""Settings of the AI service, read from the environment (D-29, IA-01, IA-04).

The service refuses to start without a strong `AI_SERVICE_TOKEN` (fail closed). Connect and
health timeouts are capped at 2 s so that "Ollama down" is known in under 3 s (IA-04).
"""

from functools import lru_cache

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

MAX_DOWN_DETECTION_TIMEOUT = 2.0


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="", case_sensitive=False, extra="ignore")

    # Shared secret with Django, sent in the X-Service-Token header (IA-01).
    ai_service_token: SecretStr = Field(min_length=32)

    # Ollama runs natively on the host (D-29).
    ollama_base_url: str = "http://host.docker.internal:11434"
    ollama_model: str = "qwen2.5:7b"
    ollama_connect_timeout: float = Field(default=2.0, gt=0, le=MAX_DOWN_DETECTION_TIMEOUT)
    # 120 s: a qwen2.5:7b draft took 97 s cold and 47 s warm on a 12-thread CPU (T-33).
    ollama_read_timeout: float = Field(default=120.0, gt=0)
    ollama_health_timeout: float = Field(default=2.0, gt=0, le=MAX_DOWN_DETECTION_TIMEOUT)
    # Total budget of one SOAP draft, retry included (IA-06: p95 ≤ 20 s on the reference
    # machine). Keep it ≥ ollama_read_timeout, or a slow first attempt ends as `ai_timeout`.
    ai_draft_timeout: float = Field(default=120.0, gt=0)

    log_level: str = "INFO"


@lru_cache
def get_settings() -> Settings:
    return Settings()
