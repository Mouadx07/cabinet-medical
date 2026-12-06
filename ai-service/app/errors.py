"""Standard error format, same as the Django API (the coding conventions §5, ENF-10).

    {"code": "snake_case_code", "message": "Phrase en français", "fields": {"field": ["…"]}}

Unexpected errors return a generic 500 without any technical detail.
"""

from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

MESSAGES = {
    "validation_error": "Certains champs sont invalides. Corrigez-les puis réessayez.",
    "invalid_service_token": "Jeton de service manquant ou invalide.",
    "not_found": "L’élément demandé est introuvable.",
    "method_not_allowed": "Cette action n’est pas disponible sur cette ressource.",
    "server_error": "Une erreur inattendue est survenue. Réessayez plus tard.",
    # AI drafts (IA-02, IA-04): the doctor's notes are never lost.
    "ai_unavailable": "Assistant indisponible, vos notes sont conservées.",
    "ai_timeout": "L’assistant n’a pas répondu à temps. Vos notes sont conservées, réessayez.",
    "ai_invalid_output": (
        "L’assistant a produit une réponse inexploitable. Vos notes sont conservées, réessayez."
    ),
    # D-61: one generation at a time on the local model.
    "ai_busy": (
        "L’assistant traite déjà une autre demande. Vos notes sont conservées, "
        "réessayez dans un instant."
    ),
    # Dictation (T-51, IA-10): the audio is never stored.
    "audio_empty": "L’enregistrement est vide. Dictez à nouveau.",
    "audio_invalid": "L’enregistrement audio est illisible. Dictez à nouveau.",
    "audio_too_long": "La dictée dépasse 60 secondes. Dictez en plusieurs fois.",
    "audio_too_large": "L’enregistrement audio est trop volumineux. Dictez en plusieurs fois.",
    "unsupported_media_type": "Format de requête non pris en charge.",
}

_STATUS_CODES = {404: "not_found", 405: "method_not_allowed"}


def error_body(code: str, fields: dict[str, list[str]] | None = None) -> dict[str, Any]:
    return {"code": code, "message": MESSAGES[code], "fields": fields or {}}


class ServiceError(Exception):
    """An error with a code from MESSAGES, rendered in the standard format."""

    def __init__(self, status_code: int, code: str) -> None:
        super().__init__(code)
        self.status_code = status_code
        self.code = code


def _field_errors(exc: RequestValidationError) -> dict[str, list[str]]:
    fields: dict[str, list[str]] = {}
    for error in exc.errors():
        # loc = ("body", "field", ...): drop the location kind, keep the field path.
        loc = [str(part) for part in error.get("loc", ())[1:]] or ["non_field_errors"]
        fields.setdefault(".".join(loc), []).append("Valeur invalide.")
    return fields


async def _service_error(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, ServiceError)  # noqa: S101 - registered for ServiceError only
    headers = {"WWW-Authenticate": "X-Service-Token"} if exc.status_code == 401 else None
    return JSONResponse(error_body(exc.code), status_code=exc.status_code, headers=headers)


async def _http_error(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, StarletteHTTPException)  # noqa: S101
    code = _STATUS_CODES.get(exc.status_code, "server_error")
    status = exc.status_code if code != "server_error" else 500
    return JSONResponse(error_body(code), status_code=status)


async def _validation_error(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RequestValidationError)  # noqa: S101
    return JSONResponse(error_body("validation_error", _field_errors(exc)), status_code=422)


async def _server_error(_: Request, __: Exception) -> JSONResponse:
    return JSONResponse(error_body("server_error"), status_code=500)


def install_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(ServiceError, _service_error)
    app.add_exception_handler(StarletteHTTPException, _http_error)
    app.add_exception_handler(RequestValidationError, _validation_error)
    app.add_exception_handler(Exception, _server_error)
