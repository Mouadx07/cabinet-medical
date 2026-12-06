"""T-52: patient summary through the Django AI gateway (IA-F3, M-16, IA-01, IA-03, IA-04,
IA-05, IA-07, IA-08, EF-57). The ai-service is always mocked with respx."""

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
from consultations.tests.factories import AmendmentFactory, ConsultationFactory
from patients.models import Patient, Sex
from patients.tests.factories import PatientFactory

pytestmark = pytest.mark.django_db

SUMMARY_URL = f"{settings.AI_SERVICE_URL}/v1/patient-summary"
META: dict[str, Any] = {
    "model": "qwen2.5:7b",
    "model_version": "sha256:abc123",
    "prompt_version": "summary_v1",
    "duration_ms": 3200,
    "prompt_tokens": 640,
    "completion_tokens": 90,
    "attempts": 1,
}
SUMMARY: dict[str, Any] = {
    "phrases": [
        {"texte": "HTA équilibrée sous amlodipine.", "sources": ["C1"]},
        {"texte": "Pneumopathie droite traitée en juin.", "sources": ["C2", "C1"]},
    ]
}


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


def _at(day: date, hour: int = 10) -> datetime:
    return timezone.make_aware(datetime(day.year, day.month, day.day, hour, 0))


@pytest.fixture
def consultation(doctor: User, patient: Patient) -> Consultation:
    """Today's draft, before which the doctor reads the summary."""
    return ConsultationFactory.create(doctor=doctor, patient=patient, date=_at(date(2026, 12, 4)))


def _finalized(patient: Patient, day: date, **fields: Any) -> Consultation:
    return ConsultationFactory.create(
        patient=patient, status=ConsultationStatus.FINALIZED, date=_at(day), **fields
    )


@pytest.fixture
def history(patient: Patient) -> list[Consultation]:
    """Two finalized consultations, most recent first (C1, C2), by another doctor too."""
    recent = _finalized(
        patient,
        date(2026, 11, 2),
        visit_reason="Contrôle tension",
        diagnosis="HTA essentielle",
        icd10_code="I10",
        plan="Amlodipine 5 mg",
    )
    older = _finalized(
        patient,
        date(2026, 6, 14),
        visit_reason="Toux fébrile",
        diagnosis="Bronchite aiguë",
        plan="Amoxicilline 7 jours",
    )
    AmendmentFactory.create(consultation=older, text="Diagnostic corrigé : pneumopathie droite.")
    return [recent, older]


def _client(user: User) -> APIClient:
    api = APIClient()
    api.force_authenticate(user)
    return api


def _post(user: User, consultation: Consultation) -> Any:
    return _client(user).post(f"/api/consultations/{consultation.pk}/ai/summary", format="json")


def _ok(summary: dict[str, Any] | None = None) -> httpx.Response:
    return httpx.Response(200, json={"summary": summary or SUMMARY, "meta": META})


def _sent(route: respx.Route) -> dict[str, Any]:
    body: dict[str, Any] = json.loads(route.calls.last.request.content)
    return body


# --- Nominal path: every sentence has a valid source (IA-F3) --------------------------------


@respx.mock
def test_iaf3_every_sentence_has_a_valid_source_id(doctor, consultation, history):
    route = respx.post(SUMMARY_URL).mock(return_value=_ok())

    response = _post(doctor, consultation)

    assert response.status_code == 200, response.content
    recent, older = history
    assert response.json() == {
        "sentences": [
            {
                "text": "HTA équilibrée sous amlodipine.",
                "sources": [{"id": str(recent.pk), "date": "2026-11-02"}],
            },
            {
                "text": "Pneumopathie droite traitée en juin.",
                "sources": [
                    {"id": str(older.pk), "date": "2026-06-14"},
                    {"id": str(recent.pk), "date": "2026-11-02"},
                ],
            },
        ],
        "consultations_count": 2,
        "model": "qwen2.5:7b",
        "prompt_version": "summary_v1",
    }
    assert route.call_count == 1
    assert route.calls.last.request.headers["X-Service-Token"] == settings.AI_SERVICE_TOKEN


@respx.mock
def test_iaf3_payload_has_only_the_patients_finalized_past_consultations(
    doctor, consultation, history, patient
):
    route = respx.post(SUMMARY_URL).mock(return_value=_ok())
    ConsultationFactory.create(patient=patient, date=_at(date(2026, 11, 20)))  # another draft
    _finalized(PatientFactory.create(), date(2026, 11, 25), diagnosis="Autre patient")

    _post(doctor, consultation)

    assert _sent(route) == {
        "age": 46,
        "sex": "F",
        "consultations": [
            {
                "ref": "C1",
                "date": "2026-11-02",
                "motif": "Contrôle tension",
                "diagnostic": "HTA essentielle (CIM-10 I10)",
                "conduite": "Amlodipine 5 mg",
                "avenants": [],
            },
            {
                "ref": "C2",
                "date": "2026-06-14",
                "motif": "Toux fébrile",
                "diagnostic": "Bronchite aiguë",
                "conduite": "Amoxicilline 7 jours",
                "avenants": ["Diagnostic corrigé : pneumopathie droite."],
            },
        ],
    }


@respx.mock
def test_iaf3_payload_keeps_the_10_most_recent_and_cuts_long_texts(doctor, consultation, patient):
    route = respx.post(SUMMARY_URL).mock(
        return_value=_ok({"phrases": [{"texte": "Suivi.", "sources": ["C1"]}]})
    )
    for day in range(1, 13):
        _finalized(patient, date(2026, 10, day), plan="x" * 1500)

    response = _post(doctor, consultation)

    items = _sent(route)["consultations"]
    assert [item["date"] for item in items] == [f"2026-10-{d:02d}" for d in range(12, 2, -1)]
    assert {len(item["conduite"]) for item in items} == {1000}
    assert response.json()["consultations_count"] == 10


@respx.mock
def test_ia05_summary_payload_has_no_identifiers(doctor, consultation, patient):
    route = respx.post(SUMMARY_URL).mock(
        return_value=_ok({"phrases": [{"texte": "Suivi.", "sources": ["C1"]}]})
    )
    past = _finalized(
        patient,
        date(2026, 9, 1),
        visit_reason="Mme Hélène Ben Saïd, CIN BK123456, tél 06 12 34 56 78",
        diagnosis="Écrire à helene.bensaid@exemple.ma",
        plan="Rappeler BENSAID",
    )
    AmendmentFactory.create(consultation=past, text="Mme Ben Saïd prévenue.")

    _post(doctor, consultation)

    raw = route.calls.last.request.content.decode().casefold()
    for forbidden in ("hélène", "helene", "ben sa", "bensaid", "bk123456", "12 34 56", "exemple"):
        assert forbidden not in raw, forbidden
    for identifier in (past.pk, patient.pk, consultation.pk, doctor.pk):
        assert str(identifier) not in raw
    item = _sent(route)["consultations"][0]
    assert set(item) == {"ref", "date", "motif", "diagnostic", "conduite", "avenants"}
    assert item["motif"] == "Mme [patient], CIN [CIN], tél [téléphone]"
    assert item["avenants"] == ["Mme [patient] prévenue."]


@respx.mock
def test_iaf3_no_finalized_history_does_not_call_the_model(doctor, consultation, patient):
    route = respx.post(SUMMARY_URL).mock(return_value=_ok())
    ConsultationFactory.create(patient=patient, date=_at(date(2026, 11, 1)))  # draft only

    response = _post(doctor, consultation)

    assert response.status_code == 200
    assert response.json() == {
        "sentences": [],
        "consultations_count": 0,
        "model": None,
        "prompt_version": None,
    }
    assert route.call_count == 0
    assert not AICall.objects.exists()


# --- Invalid answers: unknown source, schema (IA-F3, IA-02 defence in depth) ----------------

INVALID_ANSWERS = {
    "unknown_source": {"phrases": [{"texte": "Diabète.", "sources": ["C9"]}]},
    "no_source": {"phrases": [{"texte": "HTA.", "sources": []}]},
    "six_sentences": {"phrases": [{"texte": f"P{i}.", "sources": ["C1"]} for i in range(6)]},
    "no_sentence": {"phrases": []},
}


@respx.mock
@pytest.mark.parametrize("summary", INVALID_ANSWERS.values(), ids=INVALID_ANSWERS.keys())
def test_iaf3_invalid_answer_is_a_controlled_error(doctor, consultation, history, summary):
    respx.post(SUMMARY_URL).mock(return_value=_ok(summary))

    response = _post(doctor, consultation)

    assert response.status_code == 502
    assert response.json()["code"] == "ai_invalid_output"
    call = AICall.objects.get()
    assert (call.feature, call.result) == ("patient_summary", AICallResult.INVALID_OUTPUT)


@respx.mock
@pytest.mark.parametrize(
    ("status", "code"),
    [(503, "ai_unavailable"), (504, "ai_timeout"), (502, "ai_invalid_output"), (503, "ai_busy")],
)
def test_ia04_summary_service_errors_are_passed_on(doctor, consultation, history, status, code):
    respx.post(SUMMARY_URL).mock(
        return_value=httpx.Response(status, json={"code": code, "message": "…", "fields": {}})
    )

    response = _post(doctor, consultation)

    assert response.status_code == status
    assert response.json()["code"] == code


@respx.mock
def test_d61_summary_while_another_generation_runs_is_busy_and_traced(
    doctor, consultation, history
):
    respx.post(SUMMARY_URL).mock(
        return_value=httpx.Response(503, json={"code": "ai_busy", "message": "…", "fields": {}})
    )

    response = _post(doctor, consultation)

    assert response.status_code == 503
    assert response.json()["message"] == (
        "L’assistant traite déjà une autre demande. Vos notes sont conservées, "
        "réessayez dans un instant."
    )
    call = AICall.objects.get()
    assert (call.feature, call.result) == ("patient_summary", AICallResult.BUSY)


@respx.mock
def test_ia04_summary_service_down_is_unavailable(doctor, consultation, history):
    respx.post(SUMMARY_URL).mock(side_effect=httpx.ConnectError("refused"))

    response = _post(doctor, consultation)

    assert response.status_code == 503
    assert response.json()["message"] == "Assistant indisponible, vos notes sont conservées."


# --- Permissions and state (IA-01, §3.2 « Auteur », RG-16) ----------------------------------


@respx.mock
@pytest.mark.parametrize("role", [Role.SECRETAIRE, Role.RESPONSABLE, Role.ADMIN])
def test_ia01_non_doctor_cannot_get_a_summary(consultation, history, role):
    route = respx.post(SUMMARY_URL).mock(return_value=_ok())

    response = _post(UserFactory.create(role=role), consultation)

    assert response.status_code == 403
    assert route.call_count == 0


@respx.mock
def test_ia01_other_doctor_cannot_summarise_from_anothers_draft(consultation, history):
    route = respx.post(SUMMARY_URL).mock(return_value=_ok())

    response = _post(UserFactory.create(role=Role.MEDECIN), consultation)

    assert response.status_code == 403
    assert route.call_count == 0


@respx.mock
def test_rg16_no_summary_on_a_finalized_consultation(doctor, consultation, history):
    route = respx.post(SUMMARY_URL).mock(return_value=_ok())
    Consultation.objects.filter(pk=consultation.pk).update(
        status=ConsultationStatus.FINALIZED, finalized_at=timezone.now()
    )

    response = _post(doctor, consultation)

    assert response.status_code == 409
    assert response.json()["code"] == "consultation_finalized"
    assert route.call_count == 0


@respx.mock
def test_ia05_unsupported_sex_never_reaches_the_service(doctor, consultation, history, patient):
    route = respx.post(SUMMARY_URL).mock(return_value=_ok())
    Patient.objects.filter(pk=patient.pk).update(sex="X")

    response = _post(doctor, consultation)

    assert response.status_code == 409
    assert response.json()["code"] == "patient_sex_unsupported"
    assert route.call_count == 0


@respx.mock
def test_ia08_summary_shares_the_ai_throttle(doctor, consultation, history, settings):
    settings.AI_THROTTLE_RATE = "2/min"
    respx.post(SUMMARY_URL).mock(return_value=_ok())

    statuses = [_post(doctor, consultation).status_code for _ in range(3)]

    assert statuses == [200, 200, 429]


# --- Read only, traced without content (IA-03, IA-07, EF-57) --------------------------------


@respx.mock
def test_ia03_summary_writes_nothing_to_consultations(doctor, consultation, history):
    respx.post(SUMMARY_URL).mock(return_value=_ok())
    before = list(Consultation.objects.order_by("pk").values())

    _post(doctor, consultation)

    assert list(Consultation.objects.order_by("pk").values()) == before


@respx.mock
def test_ia07_summary_trace_and_audit_without_content(doctor, consultation, history):
    respx.post(SUMMARY_URL).mock(return_value=_ok())

    _post(doctor, consultation)

    call = AICall.objects.get()
    assert (call.user, call.consultation, call.feature) == (doctor, consultation, "patient_summary")
    assert (call.model, call.prompt_version, call.attempts) == ("qwen2.5:7b", "summary_v1", 1)
    assert (call.prompt_tokens, call.completion_tokens, call.result) == (640, 90, "success")
    event = AuditEvent.objects.get(action=AuditAction.AI_CALL)
    assert (event.actor, event.result) == (doctor, AuditResult.SUCCESS)
    assert event.details["feature"] == "patient_summary"
    dumped = json.dumps(event.details, ensure_ascii=False).casefold()
    for forbidden in ("hta", "amlodipine", "pneumopathie", str(consultation.pk), "ben"):
        assert forbidden not in dumped
