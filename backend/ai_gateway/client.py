"""HTTP client to the internal AI service (IA-01, IA-04, D-29).

Only Django calls the AI service: on the internal Docker network, with the shared secret in
`X-Service-Token` (never logged). Every failure becomes an `AIServiceFailure` with the
result to record (IA-07) and the error code to show (IA-04); nothing here raises a 500.

Timeouts: connect 2 s ("service down" known in under 3 s, IA-04); read
`AI_SERVICE_READ_TIMEOUT` (130 s), above the ai-service's own draft deadline (120 s) so that
the service answers `ai_timeout` itself.
"""

import logging
from typing import Any, Final

import httpx
from django.conf import settings

from ai_gateway.models import AICallResult
from common.request_context import current_request_id

logger = logging.getLogger("medicab.ai_gateway")

SERVICE_TOKEN_HEADER: Final = "X-Service-Token"  # noqa: S105 - header name, not a secret
REQUEST_ID_HEADER: Final = "X-Request-ID"
SOAP_DRAFT_PATH: Final = "/v1/soap-draft"
PATIENT_SUMMARY_PATH: Final = "/v1/patient-summary"
TRANSCRIBE_PATH: Final = "/v1/transcribe"
AUDIO_CONTENT_TYPE: Final = "application/octet-stream"

UNAVAILABLE: Final = "ai_unavailable"
TIMEOUT: Final = "ai_timeout"
INVALID_OUTPUT: Final = "ai_invalid_output"
BUSY: Final = "ai_busy"

# Error codes of the ai-service that Django passes on as they are (T-33, T-51).
_PASSED_ON: Final = {
    UNAVAILABLE: AICallResult.UNAVAILABLE,
    TIMEOUT: AICallResult.TIMEOUT,
    INVALID_OUTPUT: AICallResult.INVALID_OUTPUT,
    # D-61: one generation at a time on the local model; the doctor retries in a moment.
    BUSY: AICallResult.BUSY,
    # Dictation: the recording itself is refused (T-51); the doctor records again.
    "audio_empty": AICallResult.INVALID_INPUT,
    "audio_invalid": AICallResult.INVALID_INPUT,
    "audio_too_long": AICallResult.INVALID_INPUT,
    "audio_too_large": AICallResult.INVALID_INPUT,
}


class AIServiceFailure(Exception):
    """The AI service gave no usable answer. `code` is the error shown to the doctor."""

    def __init__(self, code: str, result: AICallResult) -> None:
        super().__init__(code)
        self.code = code
        self.result = result


def _timeout() -> httpx.Timeout:
    connect = float(settings.AI_SERVICE_CONNECT_TIMEOUT)
    return httpx.Timeout(float(settings.AI_SERVICE_READ_TIMEOUT), connect=connect, pool=connect)


def _error_code(response: httpx.Response) -> str:
    try:
        body = response.json()
    except ValueError:
        return ""
    return str(body.get("code", "")) if isinstance(body, dict) else ""


def post_soap_draft(payload: dict[str, Any]) -> dict[str, Any]:
    """POST the minimized payload; return the parsed JSON body of a 200 answer."""
    return _post(SOAP_DRAFT_PATH, json=payload)


def post_patient_summary(payload: dict[str, Any]) -> dict[str, Any]:
    """POST the minimized record (T-52, IA-F3); return the parsed JSON body of a 200 answer."""
    return _post(PATIENT_SUMMARY_PATH, json=payload)


def post_transcription(audio: bytes) -> dict[str, Any]:
    """POST the raw recording (T-51); kept in memory, never written anywhere (IA-10)."""
    return _post(TRANSCRIBE_PATH, content=audio, headers={"Content-Type": AUDIO_CONTENT_TYPE})


def _post(path: str, **request: Any) -> dict[str, Any]:
    token = str(settings.AI_SERVICE_TOKEN or "")
    if not token:
        logger.error("AI_SERVICE_TOKEN is not configured: AI drafts are unavailable")
        raise AIServiceFailure(UNAVAILABLE, AICallResult.UNAVAILABLE)
    headers = {SERVICE_TOKEN_HEADER: token}
    request_id = current_request_id()
    if request_id:
        headers[REQUEST_ID_HEADER] = request_id
    try:
        with httpx.Client(
            base_url=str(settings.AI_SERVICE_URL), timeout=_timeout(), headers=headers
        ) as client:
            response = client.post(path, **request)
    except httpx.TimeoutException as exc:
        if isinstance(exc, httpx.ConnectTimeout | httpx.PoolTimeout):
            raise AIServiceFailure(UNAVAILABLE, AICallResult.UNAVAILABLE) from None
        raise AIServiceFailure(TIMEOUT, AICallResult.TIMEOUT) from None
    except httpx.HTTPError as exc:
        logger.warning("AI service unreachable: %s", type(exc).__name__)
        raise AIServiceFailure(UNAVAILABLE, AICallResult.UNAVAILABLE) from None

    if response.status_code == httpx.codes.OK:
        try:
            body = response.json()
        except ValueError:
            raise AIServiceFailure(INVALID_OUTPUT, AICallResult.INVALID_OUTPUT) from None
        if not isinstance(body, dict):
            raise AIServiceFailure(INVALID_OUTPUT, AICallResult.INVALID_OUTPUT)
        return body

    code = _error_code(response)
    if code in _PASSED_ON:
        raise AIServiceFailure(code, _PASSED_ON[code])
    # 401 (token mismatch), 422 (contract drift), 500…: a bug on our side, never the doctor's.
    # Logged without the body (it may echo field names, never the notes, but stay strict).
    logger.error("AI service refused the call: HTTP %s %s", response.status_code, code or "-")
    raise AIServiceFailure(UNAVAILABLE, AICallResult.ERROR)
