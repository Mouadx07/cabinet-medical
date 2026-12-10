"""Standard error format for every API error (the coding conventions §5, ENF-10, D-23).

    {"code": "snake_case_code", "message": "Phrase en français", "fields": {"field": ["…"]}}

409 stale version adds `modified_by` and `modified_at`. Unexpected errors return a generic
500 without any technical detail; the traceback goes to the server log only.
"""

import logging
from typing import Any

from django.core.exceptions import PermissionDenied as DjangoPermissionDenied
from django.core.exceptions import (
    RequestDataTooBig,
    SuspiciousOperation,
    TooManyFieldsSent,
    TooManyFilesSent,
)
from django.core.exceptions import ValidationError as DjangoValidationError
from django.http import Http404
from django.utils import timezone
from rest_framework import exceptions, serializers, status
from rest_framework.fields import get_error_detail
from rest_framework.response import Response
from rest_framework.views import set_rollback

from common.locking import StaleVersionError

logger = logging.getLogger("medicab.errors")

UNKNOWN_AUTHOR = "un autre utilisateur"

# User-facing messages for the default DRF errors. A custom detail always wins.
MESSAGES = {
    "validation_error": "Certains champs sont invalides. Corrigez-les puis réessayez.",
    "parse_error": "La requête est mal formée.",
    "not_authenticated": "Vous devez être connecté pour effectuer cette action.",
    "authentication_failed": "Votre session n’est plus valide. Reconnectez-vous.",
    "permission_denied": "Vous n’avez pas l’autorisation d’effectuer cette action.",
    "not_found": "L’élément demandé est introuvable.",
    "method_not_allowed": "Cette action n’est pas disponible sur cette ressource.",
    "not_acceptable": "Le format de réponse demandé n’est pas disponible.",
    "unsupported_media_type": "Le format des données envoyées n’est pas pris en charge.",
    "throttled": "Trop de requêtes. Réessayez dans quelques instants.",
    "server_error": "Une erreur inattendue est survenue. Réessayez plus tard.",
    "payload_too_large": "Les données envoyées sont trop volumineuses.",
    "bad_request": "La requête est mal formée.",
}


class BusinessRuleError(exceptions.APIException):
    """A business rule refuses the request (e.g. D-14 last administrator): HTTP 400.

    For refusals that depend only on the request (acting on one's own account, the last
    active administrator). Conflicts that the cahier sets to 409 (EF-27 appointment overlap,
    RG-12 status transitions) need their own 409 error, not this class. The specific `code`
    lets the client tell rules apart; `message` is shown to the user as is. `fields` points the
    refusal at form fields; `extra` adds keys to the body (e.g. RG-05 duplicate `candidates`).
    """

    status_code: int = status.HTTP_400_BAD_REQUEST
    default_code = "business_rule"

    def __init__(
        self,
        code: str,
        message: str,
        *,
        fields: dict[str, list[str]] | None = None,
        extra: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(detail=message, code=code)
        self.fields = fields or {}
        self.extra = extra or {}


class PayloadTooLarge(exceptions.APIException):
    """The body exceeds DATA_UPLOAD_MAX_MEMORY_SIZE or the field / file limits: HTTP 413."""

    status_code = status.HTTP_413_REQUEST_ENTITY_TOO_LARGE
    default_code = "payload_too_large"
    default_detail = MESSAGES["payload_too_large"]


class BadRequest(exceptions.APIException):
    """Any other request Django flags as suspicious (SuspiciousOperation): HTTP 400."""

    status_code = status.HTTP_400_BAD_REQUEST
    default_code = "bad_request"
    default_detail = MESSAGES["bad_request"]


class ConflictError(BusinessRuleError):
    """The request conflicts with the current state of the data (e.g. EF-45: deleting an act
    that is already used): HTTP 409 with a specific `code`."""

    status_code = status.HTTP_409_CONFLICT
    default_code = "conflict"


def error_body(code: str, message: str, fields: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"code": code, "message": message, "fields": fields or {}}


def _plain(detail: Any) -> Any:
    """Turn DRF ErrorDetail trees into plain JSON values."""
    if isinstance(detail, dict):
        return {str(key): _plain(value) for key, value in detail.items()}
    if isinstance(detail, list):
        return [_plain(item) for item in detail]
    return str(detail)


def _fields(detail: Any) -> dict[str, Any]:
    if isinstance(detail, dict):
        return {
            key: value if isinstance(value, list | dict) else [value]
            for key, value in _plain(detail).items()
        }
    messages = _plain(detail) if isinstance(detail, list) else [_plain(detail)]
    return {"non_field_errors": messages}


def _author_name(user: Any) -> str:
    if user is None:
        return UNKNOWN_AUTHOR
    return str(user.get_full_name() or user.email)


def stale_version_response(exc: StaleVersionError) -> Response:
    current = exc.current
    name = _author_name(current.updated_by)
    local = timezone.localtime(current.updated_at)
    body = error_body("stale_version", f"Modifié par {name} à {local:%H:%M}")
    body["modified_by"] = name
    body["modified_at"] = serializers.DateTimeField().to_representation(current.updated_at)
    return Response(body, status=status.HTTP_409_CONFLICT)


def _to_api_exception(exc: Exception) -> Exception:
    if isinstance(exc, Http404):
        return exceptions.NotFound()
    if isinstance(exc, DjangoPermissionDenied):
        return exceptions.PermissionDenied()
    if isinstance(exc, DjangoValidationError):
        return exceptions.ValidationError(detail=get_error_detail(exc))
    if isinstance(exc, RequestDataTooBig | TooManyFieldsSent | TooManyFilesSent):
        return PayloadTooLarge()
    if isinstance(exc, SuspiciousOperation):
        return BadRequest()
    return exc


def exception_handler(exc: Exception, context: dict[str, Any]) -> Response:
    set_rollback()
    if isinstance(exc, StaleVersionError):
        return stale_version_response(exc)

    exc = _to_api_exception(exc)
    if not isinstance(exc, exceptions.APIException):
        logger.error("Unhandled exception in %s", context.get("view"), exc_info=exc)
        return Response(
            error_body("server_error", MESSAGES["server_error"]),
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    headers: dict[str, str] = {}
    auth_header = getattr(exc, "auth_header", None)
    if auth_header:
        headers["WWW-Authenticate"] = auth_header
    wait = getattr(exc, "wait", None)
    if wait:
        headers["Retry-After"] = str(int(wait))

    if isinstance(exc, exceptions.ValidationError):
        body = error_body("validation_error", MESSAGES["validation_error"], _fields(exc.detail))
        return Response(body, status=exc.status_code, headers=headers)

    detail = exc.detail
    code = str(getattr(detail, "code", None) or exc.default_code)
    message = str(detail)
    if isinstance(detail, dict):
        # SimpleJWT raises with a dict detail ({"detail", "code", "messages"}, in English):
        # never echo its Python repr (T-59 B-01).
        if exc.status_code == status.HTTP_401_UNAUTHORIZED:
            message = MESSAGES["authentication_failed"]
        else:
            message = MESSAGES.get(code, MESSAGES["bad_request"])
    elif message == str(exc.default_detail) or isinstance(exc, exceptions.Throttled):
        # DRF appends an English "Expected available in N seconds" to throttling errors;
        # the wait is already in the Retry-After header.
        message = MESSAGES.get(code, message)
    body = error_body(code, message, getattr(exc, "fields", None))
    body.update(getattr(exc, "extra", None) or {})
    return Response(body, status=exc.status_code, headers=headers)
