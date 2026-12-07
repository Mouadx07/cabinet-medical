"""Ollama HTTP client (D-29, IA-04, IA-07).

Ollama runs natively on the host. Connect timeout ≤ 2 s so "down" is known fast (IA-04);
the read timeout is configurable for slow generations. Every chat call logs model, model
version, prompt version, duration, token counts and result, never the messages or the
generated content (IA-07).
"""

import asyncio
import logging
import time
from dataclasses import dataclass
from typing import Any, Literal

import httpx

from app.config import Settings

logger = logging.getLogger("medicab_ai.ollama")

OllamaStatus = Literal["up", "down"]
# Where Ollama keeps the configured model, from `/api/ps` (`size_vram` vs `size`).
OllamaProcessor = Literal["gpu", "cpu", "mixed", "not_loaded", "unavailable"]
MODEL_VERSION_LENGTH = 12


class OllamaFailure(Exception):
    """Base class: Ollama could not produce an answer. Carries no content."""

    result = "error"


class OllamaUnavailable(OllamaFailure):
    """Ollama is not reachable (connection refused or connect timeout)."""

    result = "unavailable"


class OllamaTimeout(OllamaFailure):
    """Ollama accepted the connection but did not answer within the read timeout."""

    result = "timeout"


class OllamaError(OllamaFailure):
    """Ollama answered with an error status or an unreadable body."""

    result = "error"


@dataclass(frozen=True)
class ChatResult:
    content: str
    model: str
    model_version: str | None
    prompt_tokens: int | None
    completion_tokens: int | None
    duration_ms: int


class OllamaClient:
    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None):
        self.model = settings.ollama_model
        self._health_budget = settings.ollama_health_timeout
        self._health_timeout = httpx.Timeout(settings.ollama_health_timeout)
        self._model_version: str | None = None
        self._http = httpx.AsyncClient(
            base_url=settings.ollama_base_url,
            timeout=httpx.Timeout(
                connect=settings.ollama_connect_timeout,
                read=settings.ollama_read_timeout,
                write=settings.ollama_read_timeout,
                pool=settings.ollama_connect_timeout,
            ),
            transport=transport,
        )

    @property
    def timeout(self) -> httpx.Timeout:
        return self._http.timeout

    async def aclose(self) -> None:
        await self._http.aclose()

    async def _tags(self) -> list[dict[str, Any]] | None:
        """Installed models from `/api/tags`, or None if Ollama is unreachable or broken."""
        try:
            # Total budget, not per phase: a hung Ollama cannot hold /health past 2 s (IA-04).
            async with asyncio.timeout(self._health_budget):
                response = await self._http.get("/api/tags", timeout=self._health_timeout)
            response.raise_for_status()
            models = response.json().get("models", [])
        except (httpx.HTTPError, TimeoutError, ValueError, AttributeError):
            return None
        return [m for m in models if isinstance(m, dict)] if isinstance(models, list) else None

    def _remember_version(self, models: list[dict[str, Any]]) -> None:
        for entry in models:
            if self.model in (entry.get("name"), entry.get("model")):
                digest = str(entry.get("digest") or "")
                self._model_version = digest.removeprefix("sha256:")[:MODEL_VERSION_LENGTH] or None
                return

    async def ping(self) -> OllamaStatus:
        """Reachability for `/health`. Never raises (D-29: health never fails on Ollama)."""
        models = await self._tags()
        if models is None:
            return "down"
        self._remember_version(models)
        return "up"

    async def processor(self) -> OllamaProcessor:
        """GPU, CPU or both for the loaded model (`/api/ps`), for `/health`. Never raises."""
        try:
            async with asyncio.timeout(self._health_budget):
                response = await self._http.get("/api/ps", timeout=self._health_timeout)
            response.raise_for_status()
            models = response.json().get("models", [])
        except (httpx.HTTPError, TimeoutError, ValueError, AttributeError):
            return "unavailable"
        if not isinstance(models, list):
            return "unavailable"
        for entry in models:
            if isinstance(entry, dict) and self.model in (entry.get("name"), entry.get("model")):
                return _processor(entry.get("size"), entry.get("size_vram"))
        return "not_loaded"

    async def model_version(self) -> str | None:
        """Short digest of the configured model, cached; None when unknown. Never raises."""
        if self._model_version is None:
            models = await self._tags()
            if models is not None:
                self._remember_version(models)
        return self._model_version

    async def chat(
        self,
        messages: list[dict[str, str]],
        *,
        format: dict[str, Any] | str | None = None,
        options: dict[str, Any] | None = None,
        prompt_version: str | None = None,
    ) -> ChatResult:
        # think: false — no reasoning trace from thinking models (latency, IA-06; D-64).
        payload: dict[str, Any] = {
            "model": self.model,
            "messages": messages,
            "stream": False,
            "think": False,
        }
        if format is not None:
            payload["format"] = format
        if options is not None:
            payload["options"] = options
        started = time.perf_counter()
        meta: dict[str, Any] = {"model": self.model, "prompt_version": prompt_version}
        try:
            result = await self._chat(payload, started)
        except OllamaFailure as failure:
            meta["model_version"] = self._model_version
            meta["duration_ms"] = _elapsed_ms(started)
            logger.warning("ollama_chat", extra={**meta, "result": failure.result})
            raise
        meta.update(
            model_version=result.model_version,
            duration_ms=result.duration_ms,
            prompt_tokens=result.prompt_tokens,
            completion_tokens=result.completion_tokens,
        )
        logger.info("ollama_chat", extra={**meta, "result": "ok"})
        return result

    async def _chat(self, payload: dict[str, Any], started: float) -> ChatResult:
        try:
            response = await self._http.post("/api/chat", json=payload)
        except (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout) as exc:
            raise OllamaUnavailable from exc
        except httpx.TimeoutException as exc:
            raise OllamaTimeout from exc
        except httpx.HTTPError as exc:
            raise OllamaError from exc
        if response.status_code >= 400:
            raise OllamaError
        try:
            body = response.json()
            content = body["message"]["content"]
        except (ValueError, KeyError, TypeError) as exc:
            raise OllamaError from exc
        if not isinstance(content, str):
            raise OllamaError
        duration_ms = _elapsed_ms(started)
        return ChatResult(
            content=content,
            model=str(body.get("model") or self.model),
            model_version=await self.model_version(),
            prompt_tokens=_int_or_none(body.get("prompt_eval_count")),
            completion_tokens=_int_or_none(body.get("eval_count")),
            duration_ms=duration_ms,
        )


def _elapsed_ms(started: float) -> int:
    return round((time.perf_counter() - started) * 1000)


def _processor(size: object, size_vram: object) -> OllamaProcessor:
    total, vram = _int_or_none(size), _int_or_none(size_vram)
    if total is None or vram is None:
        return "unavailable"
    if vram <= 0:
        return "cpu"
    return "gpu" if vram >= total else "mixed"


def _int_or_none(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None
