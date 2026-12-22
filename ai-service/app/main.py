"""FastAPI application of the AI service (cahier §7, D-29).

- `GET /health`: for the container health check, no token. Always 200; reports whether
  Ollama is reachable but never fails because of it (D-29, IA-04).
- `/v1/*`: business routes, all behind the `X-Service-Token` dependency (IA-01).
- `POST /v1/soap-draft`: SOAP draft from the doctor's notes (§7.2, §7.3, T-33).
- `POST /v1/patient-summary`: ≤ 5-sentence record summary with sources (T-52, IA-F3).
- `POST /v1/transcribe`: French dictation, raw audio body, never stored (T-51, IA-10).
- `GET /metrics`: Prometheus metrics, no token; scraped on the internal `metrics` network
  only (ENF-26, D-66). Counts and durations, never content (app/metrics.py).

The two generation routes share one slot: while one runs, the other answers 503 `ai_busy`
at once instead of queuing in Ollama past its deadline (D-61).
"""

import asyncio
import logging
import re
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Annotated, Any

from fastapi import APIRouter, Depends, FastAPI, Request, Response
from pydantic import BaseModel

from app import metrics
from app.config import Settings, get_settings
from app.errors import ServiceError, install_error_handlers
from app.logging_config import configure_logging
from app.ollama import OllamaClient
from app.prompts import SOAP_PROMPT_VERSION, SUMMARY_PROMPT_VERSION, load_prompt
from app.security import require_service_token
from app.slot import GenerationSlot
from app.soap import SoapDraftResponse, SoapRequest, generate_soap_draft
from app.summary import SummaryRequest, SummaryResponse, generate_patient_summary
from app.transcription import WhisperTranscriber

AUDIO_CONTENT_TYPE = "application/octet-stream"

REQUEST_ID_HEADER = "X-Request-ID"
_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")

request_logger = logging.getLogger("medicab_ai.request")


def get_ollama(request: Request) -> OllamaClient:
    client: OllamaClient = request.app.state.ollama
    return client


Ollama = Annotated[OllamaClient, Depends(get_ollama)]


def get_transcriber(request: Request) -> WhisperTranscriber:
    transcriber: WhisperTranscriber = request.app.state.transcriber
    return transcriber


Transcriber = Annotated[WhisperTranscriber, Depends(get_transcriber)]


def get_slot(request: Request) -> GenerationSlot:
    slot: GenerationSlot = request.app.state.generation_slot
    return slot


Slot = Annotated[GenerationSlot, Depends(get_slot)]

v1 = APIRouter(prefix="/v1", dependencies=[Depends(require_service_token)])


@v1.get("/ping")
async def ping() -> dict[str, str]:
    """Lets Django check that its token is accepted and the service is reachable."""
    return {"status": "ok"}


@v1.post("/soap-draft")
async def soap_draft(
    payload: SoapRequest, request: Request, ollama: Ollama, slot: Slot
) -> SoapDraftResponse:
    """Draft only: nothing is saved here; the doctor accepts each section in Django (RG-19)."""
    settings: Settings = request.app.state.settings
    prompt: str = request.app.state.soap_prompt
    async with slot.hold(request.url.path):
        with metrics.generation(metrics.SOAP_DRAFT):
            return await generate_soap_draft(ollama, payload, prompt, settings.ai_draft_timeout)


@v1.post("/patient-summary")
async def patient_summary(
    payload: SummaryRequest, request: Request, ollama: Ollama, slot: Slot
) -> SummaryResponse:
    """Draft only, read by the doctor: nothing is saved anywhere (IA-F3, RG-19)."""
    settings: Settings = request.app.state.settings
    prompt: str = request.app.state.summary_prompt
    async with slot.hold(request.url.path):
        with metrics.generation(metrics.PATIENT_SUMMARY):
            return await generate_patient_summary(
                ollama, payload, prompt, settings.ai_draft_timeout
            )


async def _read_audio(request: Request, limit: int) -> bytes:
    """The raw body, in memory only and capped while it streams (never spooled to disk)."""
    media_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if media_type != AUDIO_CONTENT_TYPE:
        raise ServiceError(415, "unsupported_media_type")
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > limit:
        raise ServiceError(413, "audio_too_large")
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > limit:
            raise ServiceError(413, "audio_too_large")
        chunks.append(chunk)
    if size == 0:
        raise ServiceError(422, "audio_empty")
    return b"".join(chunks)


class TranscriptMeta(BaseModel):
    model: str
    device: str
    compute_type: str
    audio_seconds: float
    duration_ms: int


class TranscribeResponse(BaseModel):
    text: str
    meta: TranscriptMeta


@v1.post("/transcribe")
async def transcribe(request: Request, transcriber: Transcriber) -> TranscribeResponse:
    """Dictation (IA-F2): text only, inserted by the doctor; nothing is saved here (IA-10)."""
    settings: Settings = request.app.state.settings
    audio = await _read_audio(request, settings.transcribe_max_bytes)
    with metrics.generation(metrics.TRANSCRIPTION):
        result = await transcriber.transcribe(audio)
    return TranscribeResponse(
        text=result.text,
        meta=TranscriptMeta(
            model=result.model,
            device=result.device,
            compute_type=result.compute_type,
            audio_seconds=result.audio_seconds,
            duration_ms=result.duration_ms,
        ),
    )


def _request_id(request: Request) -> str:
    given = request.headers.get(REQUEST_ID_HEADER, "")
    return given if _REQUEST_ID_RE.fullmatch(given) else str(uuid.uuid4())


async def _log_request(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    request_id = _request_id(request)
    started = time.perf_counter()
    status = 500
    try:
        response = await call_next(request)
        status = response.status_code
        response.headers[REQUEST_ID_HEADER] = request_id
        return response
    finally:
        # Path only: never the query string, headers or body.
        request_logger.info(
            "request",
            extra={
                "request_id": request_id,
                "method": request.method,
                "path": request.url.path,
                "status": status,
                "duration_ms": round((time.perf_counter() - started) * 1000),
            },
        )


def create_app(settings: Settings) -> FastAPI:
    configure_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.ollama = OllamaClient(settings)
        if settings.whisper_prefetch:
            app.state.transcriber.prefetch()
        try:
            yield
        finally:
            await app.state.ollama.aclose()

    app = FastAPI(
        title="MediCAB AI service",
        version="0.1.0",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.settings = settings
    app.state.transcriber = WhisperTranscriber(settings)
    # One Ollama generation at a time, SOAP draft and summary alike (D-61).
    app.state.generation_slot = GenerationSlot()
    # Loaded once; a missing prompt file stops the service from starting.
    app.state.soap_prompt = load_prompt(SOAP_PROMPT_VERSION)
    app.state.summary_prompt = load_prompt(SUMMARY_PROMPT_VERSION)
    install_error_handlers(app)
    app.middleware("http")(_log_request)
    # Added last, so it runs first: the duration covers the logging middleware too.
    app.middleware("http")(metrics.record_request)

    @app.get("/health")
    async def health(ollama: Ollama, transcriber: Transcriber) -> dict[str, Any]:
        # Both probes share the same 2 s budget, in parallel (IA-04, D-29).
        status, processor = await asyncio.gather(ollama.ping(), ollama.processor())
        return {
            "status": "ok",
            "ollama": status,
            "model": ollama.model,
            "ollama_processor": processor if status == "up" else "unavailable",
            "whisper_model": transcriber.model_name,
            "whisper_status": transcriber.status,
            "whisper_device": transcriber.device,
            "whisper_compute_type": transcriber.compute_type,
        }

    @app.get("/metrics", include_in_schema=False)
    async def prometheus_metrics() -> Response:
        return metrics.metrics_response()

    app.include_router(v1)
    return app


app = create_app(get_settings())
