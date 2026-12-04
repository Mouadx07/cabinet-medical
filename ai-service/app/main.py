"""FastAPI application of the AI service (cahier §7, D-29).

- `GET /health`: for the container health check, no token. Always 200; reports whether
  Ollama is reachable but never fails because of it (D-29, IA-04).
- `/v1/*`: business routes, all behind the `X-Service-Token` dependency (IA-01).
- `POST /v1/soap-draft`: SOAP draft from the doctor's notes (§7.2, §7.3, T-33).
"""

import logging
import re
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Annotated, Any

from fastapi import APIRouter, Depends, FastAPI, Request, Response

from app.config import Settings, get_settings
from app.errors import install_error_handlers
from app.logging_config import configure_logging
from app.ollama import OllamaClient
from app.prompts import SOAP_PROMPT_VERSION, load_prompt
from app.security import require_service_token
from app.soap import SoapDraftResponse, SoapRequest, generate_soap_draft

REQUEST_ID_HEADER = "X-Request-ID"
_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")

request_logger = logging.getLogger("medicab_ai.request")


def get_ollama(request: Request) -> OllamaClient:
    client: OllamaClient = request.app.state.ollama
    return client


Ollama = Annotated[OllamaClient, Depends(get_ollama)]

v1 = APIRouter(prefix="/v1", dependencies=[Depends(require_service_token)])


@v1.get("/ping")
async def ping() -> dict[str, str]:
    """Lets Django check that its token is accepted and the service is reachable."""
    return {"status": "ok"}


@v1.post("/soap-draft")
async def soap_draft(payload: SoapRequest, request: Request, ollama: Ollama) -> SoapDraftResponse:
    """Draft only: nothing is saved here; the doctor accepts each section in Django (RG-19)."""
    settings: Settings = request.app.state.settings
    prompt: str = request.app.state.soap_prompt
    return await generate_soap_draft(ollama, payload, prompt, settings.ai_draft_timeout)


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
    # Loaded once; a missing prompt file stops the service from starting.
    app.state.soap_prompt = load_prompt(SOAP_PROMPT_VERSION)
    install_error_handlers(app)
    app.middleware("http")(_log_request)

    @app.get("/health")
    async def health(ollama: Ollama) -> dict[str, Any]:
        return {"status": "ok", "ollama": await ollama.ping(), "model": ollama.model}

    app.include_router(v1)
    return app


app = create_app(get_settings())
