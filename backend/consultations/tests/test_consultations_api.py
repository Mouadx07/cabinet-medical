"""Consultation lifecycle (EF-33, EF-36, EF-37, RG-14, RG-16, D-47) and its permissions (§3.2)."""

from collections.abc import Callable
from datetime import datetime
from typing import Any

import pytest
from django.db import DatabaseError, transaction
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from audit.models import AuditAction, AuditEvent
from audit.services import ClinicalContentError, log
from common.clinical import CLINICAL_FIELDS
from consultations.models import Amendment, Consultation, ConsultationStatus
from consultations.tests.factories import AmendmentFactory, ConsultationFactory
from patients.models import Patient, PatientStatus
from patients.tests.factories import PatientFactory
from scheduling.models import Appointment, AppointmentStatus
from scheduling.tests.factories import AppointmentFactory

pytestmark = pytest.mark.django_db

S = AppointmentStatus
NON_DOCTOR_ROLES = [Role.SECRETAIRE, Role.RESPONSABLE, Role.ADMIN]


def _appointment(patient: Patient, status: str = S.IN_CONSULTATION, **kwargs: Any) -> Appointment:
    return AppointmentFactory.create(patient=patient, status=status, **kwargs)


def _version(consultation: Consultation) -> int:
    consultation.refresh_from_db()
    return consultation.version


def _finalize(client: APIClient, consultation: Consultation) -> Any:
    return client.post(
        f"/api/consultations/{consultation.pk}/finalize",
        {"version": _version(consultation)},
        format="json",
    )


def _amend(client: APIClient, consultation: Consultation, **overrides: Any) -> Any:
    body = {"text": "Diagnostic corrigé : bronchite aiguë.", "motive": "Erreur de saisie"}
    return client.post(
        f"/api/consultations/{consultation.pk}/amendments", {**body, **overrides}, format="json"
    )


def _clinical_strings(details: dict[str, Any]) -> set[str]:
    names = {name for fields in CLINICAL_FIELDS.values() for name in fields}
    return names & set(details)


# --- Start (EF-33, RG-14) -----------------------------------------------------------------


def test_ef33_create_from_appointment_takes_its_patient(
    doctor_client: APIClient, doctor: User, patient: Patient
) -> None:
    appointment = _appointment(patient, doctor=doctor)

    response = doctor_client.post(
        "/api/consultations", {"appointment": str(appointment.pk)}, format="json"
    )

    assert response.status_code == 201, response.data
    assert response.data["patient"] == patient.pk
    assert response.data["appointment"] == appointment.pk
    assert response.data["doctor"] == doctor.pk
    assert response.data["status"] == ConsultationStatus.DRAFT
    assert response.data["finalized_at"] is None


def test_ef33_create_from_record_without_appointment(
    doctor_client: APIClient, patient: Patient
) -> None:
    response = doctor_client.post("/api/consultations", {"patient": str(patient.pk)}, format="json")

    assert response.status_code == 201
    assert response.data["appointment"] is None
    assert Consultation.objects.get(pk=response.data["id"]).patient == patient


def test_ef33_create_requires_patient_or_appointment(doctor_client: APIClient) -> None:
    response = doctor_client.post("/api/consultations", {}, format="json")

    assert response.status_code == 400
    assert "patient" in response.data["fields"]


def test_ef33_appointment_of_another_patient_refused(
    doctor_client: APIClient, patient: Patient
) -> None:
    appointment = _appointment(PatientFactory.create())

    response = doctor_client.post(
        "/api/consultations",
        {"patient": str(patient.pk), "appointment": str(appointment.pk)},
        format="json",
    )

    assert response.status_code == 400
    assert "appointment" in response.data["fields"]


@pytest.mark.parametrize("status", [S.SCHEDULED, S.CONFIRMED, S.ARRIVED, S.DONE, S.CANCELLED])
def test_ef33_appointment_not_in_consultation_409(
    doctor_client: APIClient, patient: Patient, status: str
) -> None:
    appointment = _appointment(patient, status=status)

    response = doctor_client.post(
        "/api/consultations", {"appointment": str(appointment.pk)}, format="json"
    )

    assert response.status_code == 409
    assert response.data["code"] == "appointment_not_in_consultation"
    assert not Consultation.objects.exists()


def test_ef33_doctor_can_open_consultation_from_colleague_appointment(
    doctor_client: APIClient, doctor: User, other_doctor: User, patient: Patient
) -> None:
    appointment = _appointment(patient, doctor=other_doctor)

    response = doctor_client.post(
        "/api/consultations", {"appointment": str(appointment.pk)}, format="json"
    )

    assert response.status_code == 201
    assert response.data["doctor"] == doctor.pk  # shared care (§3.3); the caller is the author


@pytest.mark.parametrize("status", [PatientStatus.ARCHIVED, PatientStatus.MERGED])
def test_ef33_archived_or_merged_patient_refused(doctor_client: APIClient, status: str) -> None:
    target = PatientFactory.create()
    extra = {"merged_into": target} if status == PatientStatus.MERGED else {}
    patient = PatientFactory.create(status=status, **extra)

    response = doctor_client.post("/api/consultations", {"patient": str(patient.pk)}, format="json")

    assert response.status_code == 400
    assert response.data["code"] in ("patient_archived", "patient_merged")


def test_rg14_one_consultation_per_appointment_409(
    doctor_client: APIClient, patient: Patient
) -> None:
    appointment = _appointment(patient)
    first = doctor_client.post(
        "/api/consultations", {"appointment": str(appointment.pk)}, format="json"
    )

    second = doctor_client.post(
        "/api/consultations", {"appointment": str(appointment.pk)}, format="json"
    )

    assert second.status_code == 409
    assert second.data["code"] == "consultation_exists"
    assert second.data["consultation_id"] == str(first.data["id"])
    assert Consultation.objects.filter(appointment=appointment).count() == 1


def test_rg14_database_refuses_second_consultation_for_an_appointment(patient: Patient) -> None:
    appointment = _appointment(patient)
    ConsultationFactory.create(patient=patient, appointment=appointment)

    with pytest.raises(DatabaseError), transaction.atomic():
        ConsultationFactory.create(patient=patient, appointment=appointment)


@pytest.mark.parametrize("role", NON_DOCTOR_ROLES)
def test_ef33_secretary_and_admin_cannot_create_consultation_403(
    client_for: Callable[[User], APIClient], patient: Patient, role: str
) -> None:
    client = client_for(UserFactory.create(role=role))

    response = client.post("/api/consultations", {"patient": str(patient.pk)}, format="json")

    assert response.status_code == 403
    assert not Consultation.objects.exists()


# --- Draft (EF-36, RG-26) -----------------------------------------------------------------


def test_ef36_patch_draft_with_version_saves(doctor_client: APIClient, draft: Consultation) -> None:
    response = doctor_client.patch(
        f"/api/consultations/{draft.pk}",
        {
            "visit_reason": "Fièvre",
            "anamnesis": "Depuis 2 jours",
            "examination": "Gorge rouge",
            "diagnosis": "Angine",
            "icd10_code": "J03.9",
            "plan": "Repos",
            "version": draft.version,
        },
        format="json",
    )

    assert response.status_code == 200, response.data
    assert response.data["version"] == draft.version + 1
    draft.refresh_from_db()
    assert (draft.diagnosis, draft.icd10_code, draft.plan) == ("Angine", "J03.9", "Repos")


def test_ef36_stale_version_409(doctor_client: APIClient, draft: Consultation) -> None:
    url = f"/api/consultations/{draft.pk}"
    doctor_client.patch(url, {"visit_reason": "Fièvre", "version": draft.version}, format="json")

    response = doctor_client.patch(
        url, {"visit_reason": "Toux", "version": draft.version}, format="json"
    )

    assert response.status_code == 409
    assert response.data["code"] == "stale_version"
    assert response.data["modified_by"]


def test_ef36_missing_version_400(doctor_client: APIClient, draft: Consultation) -> None:
    response = doctor_client.patch(
        f"/api/consultations/{draft.pk}", {"visit_reason": "Fièvre"}, format="json"
    )

    assert response.status_code == 400
    assert "version" in response.data["fields"]


def test_ef36_ai_sections_limited_to_text_sections(
    doctor_client: APIClient, draft: Consultation
) -> None:
    url = f"/api/consultations/{draft.pk}"
    ok = doctor_client.patch(
        url, {"ai_sections": ["diagnosis", "plan"], "version": draft.version}, format="json"
    )
    wrong = doctor_client.patch(
        url, {"ai_sections": ["systolic"], "version": draft.version + 1}, format="json"
    )

    assert ok.status_code == 200
    assert ok.data["ai_sections"] == ["diagnosis", "plan"]
    assert wrong.status_code == 400
    assert "ai_sections" in wrong.data["fields"]


def test_ef36_only_author_doctor_edits_draft(
    client_for: Callable[[User], APIClient], other_doctor: User, draft: Consultation
) -> None:
    body = {"visit_reason": "Modifié", "version": draft.version}
    url = f"/api/consultations/{draft.pk}"

    by_colleague = client_for(other_doctor).patch(url, body, format="json")
    by_secretary = client_for(UserFactory.create(role=Role.SECRETAIRE)).patch(
        url, body, format="json"
    )

    assert by_colleague.status_code == 403
    assert by_secretary.status_code == 403
    draft.refresh_from_db()
    assert draft.visit_reason == "Toux depuis 3 jours"


def test_ef36_colleague_doctor_can_read_the_draft(
    client_for: Callable[[User], APIClient], other_doctor: User, draft: Consultation
) -> None:
    response = client_for(other_doctor).get(f"/api/consultations/{draft.pk}")

    assert response.status_code == 200
    assert response.data["visit_reason"] == "Toux depuis 3 jours"


# --- Finalize (EF-37, D-47) ---------------------------------------------------------------


def test_ef37_finalize_locks_and_timestamps(doctor_client: APIClient, draft: Consultation) -> None:
    response = _finalize(doctor_client, draft)

    assert response.status_code == 200, response.data
    assert response.data["status"] == ConsultationStatus.FINALIZED
    assert response.data["finalized_at"] is not None
    draft.refresh_from_db()
    assert draft.is_finalized
    assert draft.finalized_at is not None


def test_ef37_finalize_audit_has_no_clinical_details(
    doctor_client: APIClient, doctor: User, draft: Consultation
) -> None:
    _finalize(doctor_client, draft)

    event = AuditEvent.objects.get(action=AuditAction.CONSULTATION_FINALIZE)
    assert event.actor == doctor
    assert (event.resource_type, event.resource_id) == ("consultations.consultation", str(draft.pk))
    assert _clinical_strings(event.details) == set()
    assert "Toux" not in str(event.details)


@pytest.mark.parametrize("key", ["visit_reason", "diagnosis", "systolic", "text", "motive"])
def test_d13_audit_refuses_consultation_content_as_detail_keys(key: str) -> None:
    with pytest.raises(ClinicalContentError):
        log(UserFactory.create(), AuditAction.CONSULTATION_FINALIZE, None, details={key: "x"})


def test_ef37_finalize_twice_409(doctor_client: APIClient, draft: Consultation) -> None:
    _finalize(doctor_client, draft)

    response = _finalize(doctor_client, draft)

    assert response.status_code == 409
    assert response.data["code"] == "consultation_already_finalized"


def test_ef37_finalize_stale_version_409(doctor_client: APIClient, draft: Consultation) -> None:
    response = doctor_client.post(
        f"/api/consultations/{draft.pk}/finalize", {"version": draft.version + 5}, format="json"
    )

    assert response.status_code == 409
    assert response.data["code"] == "stale_version"
    draft.refresh_from_db()
    assert not draft.is_finalized


def test_ef37_only_author_doctor_finalizes(
    client_for: Callable[[User], APIClient], other_doctor: User, draft: Consultation
) -> None:
    response = _finalize(client_for(other_doctor), draft)

    assert response.status_code == 403
    draft.refresh_from_db()
    assert not draft.is_finalized


def test_ef37_finalize_completes_appointment(
    doctor_client: APIClient, doctor: User, patient: Patient
) -> None:
    appointment = _appointment(patient, doctor=doctor)
    created = doctor_client.post(
        "/api/consultations", {"appointment": str(appointment.pk)}, format="json"
    )
    consultation = Consultation.objects.get(pk=created.data["id"])

    response = _finalize(doctor_client, consultation)

    assert response.status_code == 200
    appointment.refresh_from_db()
    assert appointment.status == S.DONE
    step = appointment.status_history.get()
    assert (step.from_status, step.to_status, step.changed_by) == (
        S.IN_CONSULTATION,
        S.DONE,
        doctor,
    )
    event = AuditEvent.objects.get(action=AuditAction.CONSULTATION_FINALIZE)
    assert event.details == {"appointment_completed": True}


def test_ef37_finalize_with_appointment_already_done_leaves_it(
    doctor_client: APIClient, doctor: User, patient: Patient
) -> None:
    appointment = _appointment(patient, status=S.DONE)
    consultation = ConsultationFactory.create(
        doctor=doctor, patient=patient, appointment=appointment
    )
    version = appointment.version

    response = _finalize(doctor_client, consultation)

    assert response.status_code == 200
    appointment.refresh_from_db()
    assert (appointment.status, appointment.version) == (S.DONE, version)
    assert not appointment.status_history.exists()


def test_ef37_finalize_without_appointment(doctor_client: APIClient, draft: Consultation) -> None:
    response = _finalize(doctor_client, draft)

    assert response.status_code == 200
    assert AuditEvent.objects.get(action=AuditAction.CONSULTATION_FINALIZE).details == {
        "appointment_completed": False
    }


# --- Finalized is immutable; amendments (RG-16) -------------------------------------------


def test_rg16_finalized_patch_rejected(doctor_client: APIClient, draft: Consultation) -> None:
    _finalize(doctor_client, draft)

    response = doctor_client.patch(
        f"/api/consultations/{draft.pk}",
        {"diagnosis": "Autre", "version": _version(draft)},
        format="json",
    )

    assert response.status_code == 409
    assert response.data["code"] == "consultation_finalized"
    draft.refresh_from_db()
    assert draft.diagnosis == ""


def test_rg16_amendment_appended_original_untouched(
    doctor_client: APIClient, doctor: User, draft: Consultation
) -> None:
    doctor_client.patch(
        f"/api/consultations/{draft.pk}",
        {"diagnosis": "Angine", "version": draft.version},
        format="json",
    )
    _finalize(doctor_client, draft)
    draft.refresh_from_db()
    before = (draft.diagnosis, draft.version, draft.updated_at)

    first = _amend(doctor_client, draft)
    second = _amend(doctor_client, draft, text="Ajout : allergie signalée.", motive="Oubli")
    detail = doctor_client.get(f"/api/consultations/{draft.pk}")

    assert first.status_code == 201, first.data
    assert first.data["author"] == doctor.pk
    assert first.data["author_name"] == "Karim Benali"
    assert first.data["created_at"]
    assert [a["motive"] for a in detail.data["amendments"]] == ["Erreur de saisie", "Oubli"]
    assert second.data["text"] == "Ajout : allergie signalée."
    draft.refresh_from_db()
    assert (draft.diagnosis, draft.version, draft.updated_at) == before


def test_rg16_amendment_audited_without_clinical_details(
    doctor_client: APIClient, draft: Consultation
) -> None:
    _finalize(doctor_client, draft)

    response = _amend(doctor_client, draft)

    event = AuditEvent.objects.get(action=AuditAction.DOCUMENT_AMEND)
    assert event.resource_id == str(draft.pk)
    assert event.details == {"amendment_id": str(response.data["id"])}
    assert _clinical_strings(event.details) == set()


def test_rg16_amendment_on_draft_refused(doctor_client: APIClient, draft: Consultation) -> None:
    response = _amend(doctor_client, draft)

    assert response.status_code == 409
    assert response.data["code"] == "consultation_not_finalized"
    assert not Amendment.objects.exists()


def test_rg16_amendment_requires_text_and_motive(
    doctor_client: APIClient, draft: Consultation
) -> None:
    _finalize(doctor_client, draft)

    response = _amend(doctor_client, draft, text="  ", motive="")

    assert response.status_code == 400
    assert {"text", "motive"} <= set(response.data["fields"])


def test_rg16_amendment_by_other_doctor_403(
    client_for: Callable[[User], APIClient],
    doctor_client: APIClient,
    other_doctor: User,
    draft: Consultation,
) -> None:
    _finalize(doctor_client, draft)

    response = _amend(client_for(other_doctor), draft)

    assert response.status_code == 403
    assert not Amendment.objects.exists()


def test_rg16_amendment_by_secretary_403(
    client_for: Callable[[User], APIClient], doctor_client: APIClient, draft: Consultation
) -> None:
    _finalize(doctor_client, draft)

    response = _amend(client_for(UserFactory.create(role=Role.SECRETAIRE)), draft)

    assert response.status_code == 403


def test_rg16_amendments_are_append_only_in_the_database() -> None:
    amendment = AmendmentFactory.create()

    with pytest.raises(DatabaseError), transaction.atomic():
        Amendment.objects.filter(pk=amendment.pk).update(text="Réécrit")
    with pytest.raises(DatabaseError), transaction.atomic():
        Amendment.objects.filter(pk=amendment.pk).delete()
    amendment.refresh_from_db()
    assert amendment.text == "Diagnostic corrigé : bronchite aiguë."


# --- Reading (RG-30) ----------------------------------------------------------------------


@pytest.mark.parametrize("role", NON_DOCTOR_ROLES)
def test_rg30_consultations_hidden_from_non_doctors(
    client_for: Callable[[User], APIClient], draft: Consultation, role: str
) -> None:
    client = client_for(UserFactory.create(role=role))

    assert client.get("/api/consultations").status_code == 403
    assert client.get(f"/api/consultations/{draft.pk}").status_code == 403


def test_ef33_list_filters_by_patient_and_status(
    doctor_client: APIClient, doctor: User, patient: Patient, draft: Consultation
) -> None:
    ConsultationFactory.create(doctor=doctor, patient=patient, status=ConsultationStatus.FINALIZED)
    ConsultationFactory.create(doctor=doctor)

    mine = doctor_client.get(f"/api/consultations?patient={patient.pk}")
    drafts = doctor_client.get(f"/api/consultations?patient={patient.pk}&status=draft")

    assert mine.data["count"] == 2
    assert [c["id"] for c in drafts.data["results"]] == [str(draft.pk)]


def test_rg14_list_filters_by_appointment(
    doctor_client: APIClient, doctor: User, patient: Patient
) -> None:
    appointment = _appointment(patient)
    linked = ConsultationFactory.create(doctor=doctor, patient=patient, appointment=appointment)
    ConsultationFactory.create(doctor=doctor, patient=patient)

    found = doctor_client.get(f"/api/consultations?appointment={appointment.pk}")
    unused = _appointment(PatientFactory.create())
    other = doctor_client.get(f"/api/consultations?appointment={unused.pk}")

    assert [c["id"] for c in found.data["results"]] == [str(linked.pk)]
    assert other.data["count"] == 0


def test_ef33_list_rows_carry_patient_identity(
    doctor_client: APIClient, patient: Patient, draft: Consultation
) -> None:
    row = doctor_client.get("/api/consultations").data["results"][0]

    assert row["patient"] == patient.pk
    assert row["patient_detail"] == {
        "id": str(patient.pk),
        "file_number": patient.file_number,
        "first_name": "Youssef",
        "last_name": "Amrani",
    }


def test_ef15_list_searches_patient_name_accent_insensitive(
    doctor_client: APIClient, doctor: User, draft: Consultation
) -> None:
    other = PatientFactory.create(first_name="Hélène", last_name="Bennani")
    found = ConsultationFactory.create(doctor=doctor, patient=other)

    by_name = doctor_client.get("/api/consultations", {"search": "helene benn"})
    by_file = doctor_client.get("/api/consultations", {"search": other.file_number})
    blank = doctor_client.get("/api/consultations", {"search": "  "})

    assert [c["id"] for c in by_name.data["results"]] == [str(found.pk)]
    assert [c["id"] for c in by_file.data["results"]] == [str(found.pk)]
    assert blank.data["count"] == 2


def test_ef33_list_filters_by_local_day_period(doctor_client: APIClient, doctor: User) -> None:
    zone = timezone.get_current_timezone()
    late = ConsultationFactory.create(
        doctor=doctor, date=datetime(2026, 12, 3, 23, 30, tzinfo=zone)
    )
    ConsultationFactory.create(doctor=doctor, date=datetime(2026, 12, 4, 0, 0, tzinfo=zone))
    ConsultationFactory.create(doctor=doctor, date=datetime(2026, 12, 1, 9, 0, tzinfo=zone))

    day = doctor_client.get(
        "/api/consultations", {"date_from": "2026-12-03", "date_to": "2026-12-03"}
    )
    since = doctor_client.get("/api/consultations", {"date_from": "2026-12-02"})
    bad = doctor_client.get("/api/consultations", {"date_from": "2026-13-45"})

    assert [c["id"] for c in day.data["results"]] == [str(late.pk)]
    assert since.data["count"] == 2
    assert bad.status_code == 400


def test_rg30_patient_counts_consultations_for_doctor_only(
    client_for: Callable[[User], APIClient], doctor_client: APIClient, draft: Consultation
) -> None:
    secretary = client_for(UserFactory.create(role=Role.SECRETAIRE))
    url = f"/api/patients/{draft.patient_id}/counts"

    assert doctor_client.get(url).data["consultations"] == 1
    assert "consultations" not in secretary.get(url).data
