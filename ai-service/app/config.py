"""Settings of the AI service, read from the environment (D-29, IA-01, IA-04).

The service refuses to start without a strong `AI_SERVICE_TOKEN` (fail closed). Connect and
health timeouts are capped at 2 s so that "Ollama down" is known in under 3 s (IA-04).
"""

from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

MAX_DOWN_DETECTION_TIMEOUT = 2.0

# Whisper models benchmarked by `make eval-dictation` (D-62); any other name is refused at
# start-up instead of failing the download in the background.
WhisperModelName = Literal["small", "medium", "large-v3-turbo"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="", case_sensitive=False, extra="ignore")

    # Shared secret with Django, sent in the X-Service-Token header (IA-01).
    ai_service_token: SecretStr = Field(min_length=32)

    # Ollama runs natively on the host (D-29).
    ollama_base_url: str = "http://host.docker.internal:11434"
    ollama_model: str = "ministral-3:3b"  # D-64 (T-57 evaluation), was qwen2.5:7b (D-29)
    ollama_connect_timeout: float = Field(default=2.0, gt=0, le=MAX_DOWN_DETECTION_TIMEOUT)
    # 120 s: a qwen2.5:7b draft took 97 s cold and 47 s warm on a 12-thread CPU (T-33).
    ollama_read_timeout: float = Field(default=120.0, gt=0)
    ollama_health_timeout: float = Field(default=2.0, gt=0, le=MAX_DOWN_DETECTION_TIMEOUT)
    # Total budget of one SOAP draft, retry included (IA-06: p95 ≤ 20 s on the reference
    # machine). Keep it ≥ ollama_read_timeout, or a slow first attempt ends as `ai_timeout`.
    ai_draft_timeout: float = Field(default=120.0, gt=0)

    # Dictation (T-51, IA-10, M-15): faster-whisper, French. `auto` picks CUDA when ctranslate2
    # sees an NVIDIA GPU, otherwise the CPU (the reference machine has no GPU, cahier §7.4).
    ai_device: Literal["auto", "cpu", "cuda"] = "auto"
    # `WHISPER_MODEL` in .env; the ai-service downloads the chosen one into the volume (D-59).
    # large-v3-turbo: most accurate within IA-10 on the CPU (make eval-dictation, D-62).
    whisper_model: WhisperModelName = "large-v3-turbo"
    # Named volume (D-59): downloaded once in the background, then used offline.
    whisper_model_dir: str = "/models/whisper"
    whisper_prefetch: bool = True
    # 4 threads (faster-whisper's default). One per vCPU oversubscribes hyper-threaded hosts:
    # 12 threads made a 11 s dictation take 21 s instead of 2.5 s in Docker on WSL2 (T-51).
    whisper_cpu_threads: int = Field(default=4, ge=1)
    # D-59: one dictation lasts at most 60 s, so IA-10 (≤ 1.5 x the audio) stays under
    # Django's 130 s read timeout. The body cap leaves room for any browser codec.
    transcribe_max_seconds: float = Field(default=60.0, gt=0)
    transcribe_max_bytes: int = Field(default=3 * 1024 * 1024, gt=0)
    transcribe_timeout: float = Field(default=120.0, gt=0)

    log_level: str = "INFO"


@lru_cache
def get_settings() -> Settings:
    return Settings()
