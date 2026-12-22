"""Prometheus metrics of the AI service (ENF-26, D-66, T-64). `GET /metrics`, no token: it is
never routed outside the internal networks (Prometheus scrapes it on `metrics`).

- HTTP: `medicab_http_request_duration_seconds` and `medicab_http_requests_total`
  {service="ai-service", method, route, status_class}; `route` = the FastAPI route path
  (`/v1/soap-draft`), `unmatched` when no route matches. `/metrics` and `/health` are not
  recorded (scrape and container health check).
- `medicab_ai_generation_duration_seconds` {function, outcome}: Ollama / Whisper time inside
  the service (IA-06), `outcome` from a fixed enum, the same values as Django's AICallResult.
- `medicab_ai_transcription_ratio`: processing time ÷ audio duration of a dictation (IA-10).

One uvicorn process: no multiprocess mode. Our own registry (no process / GC collectors), so
the only label names are `LABEL_NAMES`; values come from fixed enums or route paths. Never an
id, a note, a transcript or any patient value (IA-05, IA-07, ENF-23).
"""

import time
from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from typing import Final

from fastapi import Request, Response
from prometheus_client import (
    CONTENT_TYPE_LATEST,
    CollectorRegistry,
    Counter,
    Histogram,
    disable_created_metrics,
)
from prometheus_client import generate_latest as _generate_latest

from app.errors import ServiceError

SERVICE: Final = "ai-service"
UNMATCHED: Final = "unmatched"
OTHER_METHOD: Final = "other"
METHODS: Final = frozenset({"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"})
NOT_RECORDED: Final = frozenset({"/metrics", "/health"})

SOAP_DRAFT: Final = "soap_draft"
PATIENT_SUMMARY: Final = "patient_summary"
TRANSCRIPTION: Final = "transcription"
FUNCTIONS: Final = frozenset({SOAP_DRAFT, PATIENT_SUMMARY, TRANSCRIPTION})

# Fixed outcomes, the values of Django's `AICallResult` (ai_gateway/models.py).
SUCCESS: Final = "success"
OUTCOMES: Final = frozenset(
    {SUCCESS, "invalid_output", "invalid_input", "unavailable", "timeout", "busy", "error"}
)
_OUTCOME_OF_CODE: Final = {
    "ai_timeout": "timeout",
    "ai_unavailable": "unavailable",
    "ai_invalid_output": "invalid_output",
    "ai_busy": "busy",
    "audio_empty": "invalid_input",
    "audio_invalid": "invalid_input",
    "audio_too_long": "invalid_input",
    "audio_too_large": "invalid_input",
    "unsupported_media_type": "invalid_input",
    "validation_error": "invalid_input",
}

HTTP_BUCKETS: Final = (
    0.025,
    0.05,
    0.1,
    0.2,
    0.3,
    0.4,
    0.5,
    0.75,
    1.0,
    2.5,
    5.0,
    10.0,
    30.0,
    60.0,
    150.0,
)
GENERATION_BUCKETS: Final = (1.0, 2.5, 5.0, 10.0, 15.0, 20.0, 25.0, 30.0, 45.0, 60.0, 90.0, 120.0)
# Around IA-10 (1.5 times the audio duration).
RATIO_BUCKETS: Final = (0.1, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 3.0, 5.0)

HTTP_LABELS: Final = ("service", "method", "route", "status_class")
GENERATION_LABELS: Final = ("function", "outcome")

METRIC_NAMES: Final = frozenset(
    {
        "medicab_http_request_duration_seconds",
        "medicab_http_requests_total",
        "medicab_ai_generation_duration_seconds",
        "medicab_ai_transcription_ratio",
    }
)
LABEL_NAMES: Final = frozenset({*HTTP_LABELS, *GENERATION_LABELS, "le"})

# No `*_created` series: one fewer series per label set, nothing Prometheus needs here.
disable_created_metrics()  # type: ignore[no-untyped-call]
REGISTRY: Final = CollectorRegistry(auto_describe=True)

HTTP_DURATION: Final = Histogram(
    "medicab_http_request_duration_seconds",
    "Durée des requêtes HTTP, en secondes",
    HTTP_LABELS,
    buckets=HTTP_BUCKETS,
    registry=REGISTRY,
)
HTTP_REQUESTS: Final = Counter(
    "medicab_http_requests", "Nombre de requêtes HTTP", HTTP_LABELS, registry=REGISTRY
)
GENERATION_DURATION: Final = Histogram(
    "medicab_ai_generation_duration_seconds",
    "Durée de génération dans le service IA (Ollama, Whisper), en secondes",
    GENERATION_LABELS,
    buckets=GENERATION_BUCKETS,
    registry=REGISTRY,
)
TRANSCRIPTION_RATIO: Final = Histogram(
    "medicab_ai_transcription_ratio",
    "Temps de transcription ÷ durée de l’audio",
    buckets=RATIO_BUCKETS,
    registry=REGISTRY,
)


def generate_latest() -> bytes:
    return _generate_latest(REGISTRY)


def metrics_response() -> Response:
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)


def outcome_of(exc: BaseException | None) -> str:
    if exc is None:
        return SUCCESS
    if isinstance(exc, ServiceError):
        return _OUTCOME_OF_CODE.get(exc.code, "error")
    return "error"


@contextmanager
def generation(function: str) -> Iterator[None]:
    """Times one generation and records it with its outcome, success or failure."""
    started = time.perf_counter()
    error: BaseException | None = None
    try:
        yield
    except BaseException as exc:
        error = exc
        raise
    finally:
        GENERATION_DURATION.labels(function=function, outcome=outcome_of(error)).observe(
            time.perf_counter() - started
        )


def observe_transcription_ratio(processing_seconds: float, audio_seconds: float) -> None:
    if audio_seconds > 0:
        TRANSCRIPTION_RATIO.observe(processing_seconds / audio_seconds)


def _route(request: Request) -> str:
    route = request.scope.get("route")
    path = getattr(route, "path", None)
    return path if isinstance(path, str) else UNMATCHED


async def record_request(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    """HTTP middleware: duration and count by route template; never the path itself."""
    started = time.perf_counter()
    status = 500
    try:
        response = await call_next(request)
        status = response.status_code
        return response
    finally:
        route = _route(request)
        if route not in NOT_RECORDED:
            labels = {
                "service": SERVICE,
                "method": request.method if request.method in METHODS else OTHER_METHOD,
                "route": route,
                "status_class": f"{min(max(status // 100, 1), 5)}xx",
            }
            HTTP_DURATION.labels(**labels).observe(time.perf_counter() - started)
            HTTP_REQUESTS.labels(**labels).inc()
