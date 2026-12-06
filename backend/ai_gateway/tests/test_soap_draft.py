"""T-34: SOAP draft through the Django AI gateway (§7.2 steps 2-3, IA-01, IA-04, IA-05,
IA-07, IA-08, EF-57). The ai-service is always mocked with respx."""

import json
from datetime import date, datetime
from typing import Any

import httpx
import pytest
import respx
from django.conf import settings
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from ai_gateway.models import AICall, AICallResult
from audit.models import AuditAction, AuditEvent, AuditResult
from consultations.models import Consultation, ConsultationStatus
from consultations.tests.factories import ConsultationFactory
from patients.models import Patient, Sex
from patients.tests.factories import PatientFactory

pytestmark = pytest.mark.django_db

SOAP_URL = f"{settings.AI_SERVICE_URL}/v1/soap-draft"
NOTES = "Toux sèche depuis 3 jours, T° 38,2. TA 120/80. Probable virose."

DRAFT: dict[str, Any] = {
    "subjectif": "Toux sèche depuis 3 jours.",
    "objectif": {
        "constantes": {
            "ta_systolique": 120,
            "ta_diastolique": 80,
            "temperature": 38.2,
            "fc": None,
            "poids": None,
            "spo2": None,
        },
        "examen": None,
    },
    "analyse": "Probable virose.",
    "plan": None,
    "informations_manquantes": ["Fréquence cardiaque"],
    "avertissements": [],
}
META: dict[str, Any] = {
    "model": "qwen2.5:7b",
    "model_version": "sha256:abc123",
    "prompt_version": "soap_v1",
    "duration_ms": 4710,
    "prompt_tokens": 512,
    "completion_tokens": 230,
    "attempts": 1,
}
CONTENT_FIELDS = {"prompt", "notes", "response", "output", "content", "text", "draft", "input"}


@pytest.fixture
def patient() -> Patient:
    return PatientFactory.create(
        first_name="Hélène",
        last_name="Ben Saïd",
        sex=Sex.FEMALE,
        birth_date=date(1980, 6, 15),
        cin="BK123456",
        phone="+212612345678",
        email="helene.bensaid@exemple.ma",
    )


@pytest.fixture
def doctor() -> User:
    return UserFactory.create(role=Role.MEDECIN)


@pytest.fixture
def consultation(doctor: User, patient: Patient) -> Consultation:
    return ConsultationFactory.create(
        doctor=doctor,
        patient=patient,
        date=timezone.make_aware(datetime(2026, 12, 4, 10, 0)),
    )


def _client(user: User) -> APIClient:
    api = APIClient()
    api.force_authenticate(user)
    return api


def _url(consultation: Consultation) -> str:
    return f"/api/consultations/{consultation.pk}/ai/soap-draft"


def _post(user: User, consultation: Consultation, notes: str = NOTES) -> Any:
    return _client(user).post(_url(consultation), {"notes": notes}, format="json")


def _ok() -> httpx.Response:
    return httpx.Response(200, json={"draft": DRAFT, "meta": META})


def _sent(route: respx.Route) -> dict[str, Any]:
    body: dict[str, Any] = json.loads(route.calls.last.request.content)
    return body


# --- Nominal path ---------------------------------------------------------------------------------


@respx.mock
def test_ia01_doctor_author_gets_the_draft(doctor, consultation):
    route = respx.post(SOAP_URL).mock(return_value=_ok())

    response = _post(doctor, consultation)

    assert response.status_code == 200, response.content
    assert response.json() == {"draft": DRAFT, "model": "qwen2.5:7b", "prompt_version": "soap_v1"}
    assert route.call_count == 1


@respx.mock
def test_ia01_service_token_is_sent(doctor, consultation):
    route = respx.post(SOAP_URL).mock(return_value=_ok())

    _post(doctor, consultation)

    assert route.calls.last.request.headers["X-Service-Token"] == settings.AI_SERVICE_TOKEN


@respx.mock
def test_ia03_rg19_draft_does_not_modify_the_consultation(doctor, consultation):
    respx.post(SOAP_URL).mock(return_value=_ok())
    before = Consultation.objects.values().get(pk=consultation.pk)

    _post(doctor, consultation)

    assert Consultation.objects.values().get(pk=consultation.pk) == before


# --- IA-05 minimization ---------------------------------------------------------------------------


@respx.mock
def test_ia05_payload_sent_to_ai_contains_no_name_cin_phone_email(doctor, consultation, patient):
    route = respx.post(SOAP_URL).mock(return_value=_ok())
    notes = (
        f"Mme {patient.first_name} {patient.last_name.upper()}, CIN bk 123456, "
        "tél 06 12 34 56 78, mail HELENE.BENSAID@exemple.ma. " + NOTES
    )

    _post(doctor, consultation, notes)

    sent = _sent(route)
    assert set(sent) == {"notes", "age", "sex"}
    assert sent["age"] == 46
    assert sent["sex"] == "F"
    assert sent["notes"] == ("Mme [patient], CIN [CIN], tél [téléphone], mail [e-mail]. " + NOTES)
    raw = route.calls.last.request.content.decode().casefold()
    for identifier in (
        "hélène",
        "helene",
        "ben saïd",
        "bensaid",
        "bk123456",
        "123456",
        "612345678",
        "exemple.ma",
        patient.file_number.casefold(),
        str(patient.pk),
        str(consultation.pk),
    ):
        assert identifier not in raw, identifier


@pytest.mark.parametrize(("value", "expected"), [(Sex.MALE, "M"), (Sex.FEMALE, "F")])
@respx.mock
def test_ia05_every_patient_sex_value_is_mapped_explicitly(doctor, consultation, value, expected):
    assert {value for value, _ in Sex.choices} == {"M", "F"}  # a new value must be mapped here
    Patient.objects.filter(pk=consultation.patient_id).update(sex=value)
    route = respx.post(SOAP_URL).mock(return_value=_ok())

    _post(doctor, consultation)

    assert _sent(route)["sex"] == expected


@pytest.mark.parametrize("value", ["H", "X", ""])
@respx.mock
def test_ia05_unknown_sex_never_reaches_the_service(doctor, consultation, value):
    Patient.objects.filter(pk=consultation.patient_id).update(sex=value)
    route = respx.post(SOAP_URL).mock(return_value=_ok())

    response = _post(doctor, consultation)

    assert response.status_code == 409
    assert response.json()["code"] == "patient_sex_unsupported"
    assert route.call_count == 0
    assert not AICall.objects.exists()


@pytest.mark.parametrize(("birth_date", "age"), [(date(1980, 12, 4), 46), (date(1980, 12, 5), 45)])
@respx.mock
def test_ia05_age_in_full_years_at_the_consultation_date(doctor, consultation, birth_date, age):
    Patient.objects.filter(pk=consultation.patient_id).update(birth_date=birth_date)
    route = respx.post(SOAP_URL).mock(return_value=_ok())

    _post(doctor, consultation)

    assert _sent(route)["age"] == age


# --- Permissions (IA-01, §3.2, §7.2 step 2) -------------------------------------------------------


@pytest.mark.parametrize("role", [Role.SECRETAIRE, Role.RESPONSABLE, Role.ADMIN])
@respx.mock
def test_ia01_non_doctor_roles_get_403(consultation, role):
    route = respx.post(SOAP_URL).mock(return_value=_ok())

    response = _post(UserFactory.create(role=role), consultation)

    assert response.status_code == 403
    assert route.call_count == 0
    assert not AICall.objects.exists()


@respx.mock
def test_ia01_another_doctor_gets_403(consultation):
    route = respx.post(SOAP_URL).mock(return_value=_ok())

    response = _post(UserFactory.create(role=Role.MEDECIN), consultation)

    assert response.status_code == 403
    assert route.call_count == 0


def test_ia01_unauthenticated_gets_401(consultation):
    response = APIClient().post(_url(consultation), {"notes": NOTES}, format="json")

    assert response.status_code == 401


def test_ia01_unknown_consultation_gets_404(doctor):
    response = _client(doctor).post(
        "/api/consultations/00000000-0000-0000-0000-000000000000/ai/soap-draft",
        {"notes": NOTES},
        format="json",
    )

    assert response.status_code == 404


@respx.mock
def test_rg16_finalized_consultation_gets_409(doctor, patient):
    finalized = ConsultationFactory.create(
        doctor=doctor, patient=patient, status=ConsultationStatus.FINALIZED
    )
    route = respx.post(SOAP_URL).mock(return_value=_ok())

    response = _post(doctor, finalized)

    assert response.status_code == 409
    assert response.json()["code"] == "consultation_finalized"
    assert route.call_count == 0


@pytest.mark.parametrize("notes", ["", "   \n ", "x" * 10_001])
@respx.mock
def test_ia05_invalid_notes_are_refused_without_calling_the_service(doctor, consultation, notes):
    route = respx.post(SOAP_URL).mock(return_value=_ok())

    response = _post(doctor, consultation, notes)

    assert response.status_code == 400
    assert response.json()["code"] == "validation_error"
    assert "notes" in response.json()["fields"]
    assert route.call_count == 0


@respx.mock
def test_ia05_notes_longer_than_the_limit_once_masked_are_refused(doctor, consultation):
    route = respx.post(SOAP_URL).mock(return_value=_ok())
    # 10 000 characters as typed; each "Saïd" (4) becomes "[patient]" (9) once masked.
    notes = ("Saïd " * 2000)[:10_000]

    response = _post(doctor, consultation, notes)

    assert response.status_code == 400
    assert response.json()["code"] == "validation_error"
    assert "masqués" in response.json()["fields"]["notes"][0]
    assert route.call_count == 0
    assert not AICall.objects.exists()


@respx.mock
def test_ia05_masked_notes_at_the_limit_are_sent(doctor, consultation):
    route = respx.post(SOAP_URL).mock(return_value=_ok())
    notes = "Saïd " + "x" * 9_990  # 9 995 characters, 10 000 once masked

    response = _post(doctor, consultation, notes)

    assert response.status_code == 200
    assert len(_sent(route)["notes"]) == 10_000


# --- IA-08 throttle -------------------------------------------------------------------------------


@respx.mock
def test_ia08_eleventh_call_in_a_minute_returns_429(doctor, consultation):
    route = respx.post(SOAP_URL).mock(return_value=_ok())

    statuses = [_post(doctor, consultation).status_code for _ in range(11)]

    assert statuses == [200] * 10 + [429]
    assert route.call_count == 10
    last = _post(doctor, consultation)
    assert last.json()["code"] == "throttled"
    assert "Retry-After" in last.headers


@respx.mock
def test_ia08_quota_is_per_user(doctor, consultation, patient):
    respx.post(SOAP_URL).mock(return_value=_ok())
    for _ in range(10):
        _post(doctor, consultation)
    other = UserFactory.create(role=Role.MEDECIN)
    own = ConsultationFactory.create(doctor=other, patient=patient)

    assert _post(doctor, consultation).status_code == 429
    assert _post(other, own).status_code == 200


# --- IA-07 / EF-57 trace --------------------------------------------------------------------------


@respx.mock
def test_ia07_success_records_ai_call_with_meta_and_no_content(doctor, consultation):
    respx.post(SOAP_URL).mock(return_value=_ok())

    _post(doctor, consultation)

    call = AICall.objects.get()
    assert (call.user, call.consultation, call.feature) == (doctor, consultation, "soap_draft")
    assert (call.model, call.model_version, call.prompt_version) == (
        "qwen2.5:7b",
        "sha256:abc123",
        "soap_v1",
    )
    assert (call.duration_ms, call.prompt_tokens, call.completion_tokens, call.attempts) == (
        4710,
        512,
        230,
        1,
    )
    assert call.result == AICallResult.SUCCESS
    assert not {field.name for field in AICall._meta.get_fields()} & CONTENT_FIELDS


@respx.mock
def test_ef57_ai_call_audit_event_has_no_consultation_or_content(doctor, consultation):
    respx.post(SOAP_URL).mock(return_value=_ok())

    _post(doctor, consultation, "Mme Hélène Ben Saïd. " + NOTES)

    event = AuditEvent.objects.get(action=AuditAction.AI_CALL)
    assert event.actor == doctor
    assert event.result == AuditResult.SUCCESS
    assert event.resource_type == "ai_gateway.aicall"
    assert set(event.details) == {
        "feature",
        "model",
        "model_version",
        "prompt_version",
        "duration_ms",
        "prompt_tokens",
        "completion_tokens",
        "result",
    }
    dumped = json.dumps(event.details, ensure_ascii=False).casefold()
    for forbidden in (str(consultation.pk), str(consultation.patient_id), "toux", "virose", "ben"):
        assert forbidden not in dumped


# --- IA-04 controlled errors ----------------------------------------------------------------------


def _service_error(status: int, code: str) -> httpx.Response:
    return httpx.Response(status, json={"code": code, "message": "…", "fields": {}})


@pytest.mark.parametrize(
    ("mock", "status", "code", "result"),
    [
        (
            {"return_value": _service_error(503, "ai_unavailable")},
            503,
            "ai_unavailable",
            AICallResult.UNAVAILABLE,
        ),
        (
            {"return_value": _service_error(504, "ai_timeout")},
            504,
            "ai_timeout",
            AICallResult.TIMEOUT,
        ),
        (
            {"return_value": _service_error(502, "ai_invalid_output")},
            502,
            "ai_invalid_output",
            AICallResult.INVALID_OUTPUT,
        ),
        # D-61: another generation is running on the local model.
        ({"return_value": _service_error(503, "ai_busy")}, 503, "ai_busy", AICallResult.BUSY),
        ({"side_effect": httpx.ConnectError}, 503, "ai_unavailable", AICallResult.UNAVAILABLE),
        ({"side_effect": httpx.ConnectTimeout}, 503, "ai_unavailable", AICallResult.UNAVAILABLE),
        ({"side_effect": httpx.ReadTimeout}, 504, "ai_timeout", AICallResult.TIMEOUT),
        (
            {"return_value": _service_error(401, "invalid_service_token")},
            503,
            "ai_unavailable",
            AICallResult.ERROR,
        ),
        (
            {"return_value": _service_error(422, "validation_error")},
            503,
            "ai_unavailable",
            AICallResult.ERROR,
        ),
        (
            {"return_value": httpx.Response(500, text="boom")},
            503,
            "ai_unavailable",
            AICallResult.ERROR,
        ),
        (
            {"return_value": httpx.Response(200, text="not json")},
            502,
            "ai_invalid_output",
            AICallResult.INVALID_OUTPUT,
        ),
        (
            {"return_value": httpx.Response(200, json=[1, 2])},
            502,
            "ai_invalid_output",
            AICallResult.INVALID_OUTPUT,
        ),
        (
            {"return_value": httpx.Response(200, json={"draft": {"subjectif": 1}, "meta": META})},
            502,
            "ai_invalid_output",
            AICallResult.INVALID_OUTPUT,
        ),
    ],
)
@respx.mock
def test_ia04_failures_become_controlled_errors_and_are_traced(
    doctor, consultation, mock, status, code, result
):
    respx.post(SOAP_URL).mock(**mock)
    before = Consultation.objects.values().get(pk=consultation.pk)

    response = _post(doctor, consultation)

    assert response.status_code == status
    body = response.json()
    assert body["code"] == code
    assert "vos notes sont conservées" in body["message"].casefold()
    assert Consultation.objects.values().get(pk=consultation.pk) == before
    call = AICall.objects.get()
    assert (call.result, call.consultation, call.model, call.prompt_version) == (
        result,
        consultation,
        "",
        "",
    )
    event = AuditEvent.objects.get(action=AuditAction.AI_CALL)
    assert event.result == AuditResult.FAILURE


def test_ia04_unavailable_message_matches_the_cahier(doctor, consultation, settings):
    settings.AI_SERVICE_TOKEN = ""

    response = _post(doctor, consultation)

    assert response.status_code == 503
    assert response.json()["message"] == "Assistant indisponible, vos notes sont conservées."
    assert AICall.objects.get().result == AICallResult.UNAVAILABLE


def test_ia04_client_uses_a_short_connect_and_a_long_read_timeout():
    from ai_gateway.client import _timeout

    timeout = _timeout()

    assert timeout.connect is not None
    assert timeout.connect < 3  # "Ollama down" in under 3 s (IA-04)
    assert timeout.read == settings.AI_SERVICE_READ_TIMEOUT
    assert settings.AI_SERVICE_READ_TIMEOUT > 120  # above the ai-service AI_DRAFT_TIMEOUT
