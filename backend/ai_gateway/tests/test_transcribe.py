"""T-51: dictation through the Django AI gateway (M-15, IA-F2, IA-10, IA-01, IA-04, IA-07,
IA-08, EF-57, D-59). The ai-service is always mocked with respx."""

import tempfile
from collections.abc import Iterator
from datetime import datetime
from typing import Any

import httpx
import pytest
import respx
from django.conf import settings
from django.core.cache import cache
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from ai_gateway.models import AICall, AICallResult
from audit.models import AuditAction, AuditEvent, AuditResult
from consultations.models import Consultation, ConsultationStatus
from consultations.tests.factories import ConsultationFactory

pytestmark = pytest.mark.django_db

TRANSCRIBE_URL = f"{settings.AI_SERVICE_URL}/v1/transcribe"
AUDIO = b"\x1aE\xdf\xa3 fake webm/opus recording" * 20
TEXT = "Céphalées matinales depuis une semaine, pas de douleur thoracique."
META: dict[str, Any] = {
    "model": "faster-whisper-small",
    "device": "cpu",
    "compute_type": "int8",
    "audio_seconds": 6.4,
    "duration_ms": 2100,
}
OCTET = "application/octet-stream"


@pytest.fixture(autouse=True)
def _fresh_throttle() -> Iterator[None]:
    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def doctor() -> User:
    return UserFactory.create(role=Role.MEDECIN)


@pytest.fixture
def consultation(doctor: User) -> Consultation:
    return ConsultationFactory.create(
        doctor=doctor, date=timezone.make_aware(datetime(2026, 12, 5, 10, 0))
    )


def _client(user: User) -> APIClient:
    api = APIClient()
    api.force_authenticate(user)
    return api


def _url(consultation: Consultation) -> str:
    return f"/api/consultations/{consultation.pk}/ai/transcribe"


def _post(user: User, consultation: Consultation, audio: bytes = AUDIO, **extra: Any) -> Any:
    content_type = extra.pop("content_type", OCTET)
    return _client(user).post(_url(consultation), audio, content_type=content_type, **extra)


def _ok(text: str = TEXT) -> httpx.Response:
    return httpx.Response(200, json={"text": text, "meta": META})


def _error(status: int, code: str) -> httpx.Response:
    return httpx.Response(status, json={"code": code, "message": "…", "fields": {}})


# --- Nominal path ---------------------------------------------------------------------------


@respx.mock
def test_ia10_doctor_author_gets_the_dictated_text(doctor, consultation):
    route = respx.post(TRANSCRIBE_URL).mock(return_value=_ok())

    response = _post(doctor, consultation)

    assert response.status_code == 200, response.content
    assert response.json() == {"text": TEXT, "audio_seconds": 6.4}
    request = route.calls.last.request
    assert request.content == AUDIO  # the raw recording, nothing added (IA-05)
    assert request.headers["Content-Type"] == OCTET
    assert request.headers["X-Service-Token"] == settings.AI_SERVICE_TOKEN


@respx.mock
def test_ia10_empty_transcript_is_a_success(doctor, consultation):
    respx.post(TRANSCRIBE_URL).mock(return_value=_ok(""))

    response = _post(doctor, consultation)

    assert response.status_code == 200
    assert response.json()["text"] == ""


@respx.mock
def test_rg19_dictation_does_not_modify_the_consultation(doctor, consultation):
    respx.post(TRANSCRIBE_URL).mock(return_value=_ok())
    before = Consultation.objects.values().get(pk=consultation.pk)

    _post(doctor, consultation)

    assert Consultation.objects.values().get(pk=consultation.pk) == before


# --- Audio never stored (IA-10), trace without content (IA-07, EF-57) -------------------------


@respx.mock
def test_ia10_audio_never_written_to_a_temporary_file(doctor, consultation, monkeypatch):
    respx.post(TRANSCRIBE_URL).mock(return_value=_ok())

    def no_temp(*_args: Any, **_kwargs: Any) -> Any:
        raise AssertionError("the audio must stay in memory")

    for name in ("NamedTemporaryFile", "SpooledTemporaryFile", "TemporaryFile", "mkstemp"):
        monkeypatch.setattr(tempfile, name, no_temp)
    big = b"\x00" * (2 * 1024 * 1024 + 1)  # above Django's in-memory upload threshold (2.5 MB)

    response = _post(doctor, consultation, big + AUDIO)

    assert response.status_code == 200, response.content


@respx.mock
def test_ia10_audio_and_text_are_not_persisted(doctor, consultation):
    respx.post(TRANSCRIBE_URL).mock(return_value=_ok())

    _post(doctor, consultation)

    call = AICall.objects.get()
    stored = " ".join(str(value) for value in AICall.objects.values().get().values())
    assert "Céphalées" not in stored
    assert "fake webm" not in stored
    assert call.feature == "transcription"
    assert call.model == "faster-whisper-small"
    assert call.prompt_version == ""
    assert call.duration_ms == 2100
    assert call.result == AICallResult.SUCCESS
    assert call.consultation_id == consultation.pk
    assert not any(isinstance(field.default, bytes) for field in AICall._meta.fields)


@respx.mock
def test_ef57_dictation_is_audited_without_content(doctor, consultation):
    respx.post(TRANSCRIBE_URL).mock(return_value=_ok())

    _post(doctor, consultation)

    event = AuditEvent.objects.get(action=AuditAction.AI_CALL)
    assert event.result == AuditResult.SUCCESS
    assert event.details["feature"] == "transcription"
    assert "Céphalées" not in str(event.details)
    assert str(consultation.pk) not in str(event.details)  # D-11: the link stays off the audit


# --- Permissions (IA-01, §3.2) ---------------------------------------------------------------


@pytest.mark.parametrize("role", [Role.SECRETAIRE, Role.RESPONSABLE, Role.ADMIN])
@respx.mock
def test_ia01_non_doctors_cannot_dictate(role, consultation):
    route = respx.post(TRANSCRIBE_URL).mock(return_value=_ok())

    response = _post(UserFactory.create(role=role), consultation)

    assert response.status_code == 403
    assert response.json()["code"] == "permission_denied"
    assert route.call_count == 0


@respx.mock
def test_ia01_another_doctor_cannot_dictate_into_the_draft(consultation):
    route = respx.post(TRANSCRIBE_URL).mock(return_value=_ok())

    response = _post(UserFactory.create(role=Role.MEDECIN), consultation)

    assert response.status_code == 403
    assert route.call_count == 0


def test_ia01_anonymous_gets_401(consultation):
    response = APIClient().post(_url(consultation), AUDIO, content_type=OCTET)

    assert response.status_code == 401


@respx.mock
def test_rg16_finalized_consultation_refuses_dictation(doctor):
    finalized = ConsultationFactory.create(doctor=doctor, status=ConsultationStatus.FINALIZED)
    route = respx.post(TRANSCRIBE_URL).mock(return_value=_ok())

    response = _post(doctor, finalized)

    assert response.status_code == 409
    assert response.json()["code"] == "consultation_finalized"
    assert route.call_count == 0


@respx.mock
def test_ia08_eleventh_call_in_a_minute_is_throttled(doctor, consultation):
    respx.post(TRANSCRIBE_URL).mock(return_value=_ok())

    statuses = [_post(doctor, consultation).status_code for _ in range(11)]

    assert statuses[:10] == [200] * 10
    assert statuses[10] == 429


# --- Validation errors -----------------------------------------------------------------------


@respx.mock
def test_ia10_empty_body_is_refused_before_the_ai_service(doctor, consultation):
    route = respx.post(TRANSCRIBE_URL).mock(return_value=_ok())

    response = _post(doctor, consultation, b"")

    assert response.status_code == 400
    assert response.json() == {
        "code": "audio_empty",
        "message": "L’enregistrement est vide. Dictez à nouveau.",
        "fields": {},
    }
    assert route.call_count == 0


@respx.mock
def test_ia10_body_over_3_mib_is_refused_before_the_ai_service(doctor, consultation):
    route = respx.post(TRANSCRIBE_URL).mock(return_value=_ok())

    response = _post(doctor, consultation, b"\x00" * (settings.AI_TRANSCRIBE_MAX_BYTES + 1))

    assert response.status_code == 400
    assert response.json()["code"] == "audio_too_large"
    assert response.json()["fields"] == {}
    assert route.call_count == 0


@respx.mock
def test_ia10_body_at_the_cap_is_accepted(doctor, consultation):
    respx.post(TRANSCRIBE_URL).mock(return_value=_ok())

    response = _post(doctor, consultation, b"\x00" * settings.AI_TRANSCRIBE_MAX_BYTES)

    assert response.status_code == 200


@respx.mock
def test_ia10_json_body_is_unsupported_media_type(doctor, consultation):
    route = respx.post(TRANSCRIBE_URL).mock(return_value=_ok())

    response = _client(doctor).post(_url(consultation), {"audio": "x"}, format="json")

    assert response.status_code == 415
    assert response.json()["code"] == "unsupported_media_type"
    assert route.call_count == 0


@pytest.mark.parametrize(
    ("code", "message"),
    [
        ("audio_empty", "L’enregistrement est vide. Dictez à nouveau."),
        ("audio_invalid", "L’enregistrement audio est illisible. Dictez à nouveau."),
        ("audio_too_long", "La dictée dépasse 60 secondes. Dictez en plusieurs fois."),
        (
            "audio_too_large",
            "L’enregistrement audio est trop volumineux. Dictez en plusieurs fois.",
        ),
    ],
)
@respx.mock
def test_ia10_refused_recording_becomes_a_french_400(doctor, consultation, code, message):
    status = 413 if code == "audio_too_large" else 422
    respx.post(TRANSCRIBE_URL).mock(return_value=_error(status, code))

    response = _post(doctor, consultation)

    assert response.status_code == 400
    assert response.json() == {"code": code, "message": message, "fields": {}}
    assert AICall.objects.get().result == AICallResult.INVALID_INPUT


# --- Controlled AI failures (IA-04) ----------------------------------------------------------


@pytest.mark.parametrize(
    ("answer", "status", "code", "result"),
    [
        (_error(503, "ai_unavailable"), 503, "ai_unavailable", AICallResult.UNAVAILABLE),
        (_error(504, "ai_timeout"), 504, "ai_timeout", AICallResult.TIMEOUT),
        (_error(401, "invalid_service_token"), 503, "ai_unavailable", AICallResult.ERROR),
        (_error(500, "server_error"), 503, "ai_unavailable", AICallResult.ERROR),
        (httpx.Response(200, json={"text": 42}), 502, "ai_invalid_output", "invalid_output"),
        (httpx.Response(200, text="not json"), 502, "ai_invalid_output", "invalid_output"),
    ],
)
@respx.mock
def test_ia04_ai_failures_are_controlled(doctor, consultation, answer, status, code, result):
    respx.post(TRANSCRIBE_URL).mock(return_value=answer)

    response = _post(doctor, consultation)

    assert response.status_code == status
    assert response.json()["code"] == code
    assert response.json()["fields"] == {}
    call = AICall.objects.get()
    assert (call.feature, call.result, call.model) == ("transcription", result, "")
    assert AuditEvent.objects.get(action=AuditAction.AI_CALL).result == AuditResult.FAILURE


@respx.mock
def test_ia04_service_down_answers_ai_unavailable(doctor, consultation):
    respx.post(TRANSCRIBE_URL).mock(side_effect=httpx.ConnectError("refused"))

    response = _post(doctor, consultation)

    assert response.status_code == 503
    assert response.json()["message"] == "Assistant indisponible, vos notes sont conservées."


@respx.mock
def test_ia04_read_timeout_answers_ai_timeout(doctor, consultation):
    respx.post(TRANSCRIBE_URL).mock(side_effect=httpx.ReadTimeout("slow"))

    response = _post(doctor, consultation)

    assert response.status_code == 504
    assert response.json()["code"] == "ai_timeout"
