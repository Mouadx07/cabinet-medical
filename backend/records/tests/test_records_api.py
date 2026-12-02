"""Medical record lists (EF-19 → EF-21), record opening (EF-57), RG-26, RG-27, RG-30."""

from collections.abc import Callable
from typing import Any

import pytest
from django.db import IntegrityError
from rest_framework.test import APIClient

from accounts.models import User
from accounts.tests.factories import UserFactory
from audit.models import AuditAction, AuditEvent
from documents import links
from documents.tests.factories import AttachmentFactory
from patients.models import Patient, PatientStatus
from patients.tests.factories import PatientFactory
from records.models import Allergy, Antecedent, CurrentTreatment
from records.tests.conftest import NON_DOCTOR_ROLES
from records.tests.factories import AllergyFactory, AntecedentFactory, CurrentTreatmentFactory

pytestmark = pytest.mark.django_db

ALLERGY = {
    "substance": "Pénicilline",
    "dci_or_class": "Pénicillines",
    "type": "drug",
    "reaction": "Urticaire",
    "severity": "severe",
}


def _record_url(patient: Patient, kind: str) -> str:
    return f"/api/patients/{patient.pk}/{kind}"


# --- EF-19 antecedents ----------------------------------------------------------------------


def test_ef19_antecedent_create_list_by_type(doctor_client: APIClient, patient: Patient) -> None:
    for kind, label in [
        ("medical", "Diabète de type 2"),
        ("surgical", "Appendicectomie"),
        ("family", "Diabète chez la mère"),
        ("habit", "Tabagisme actif"),
    ]:
        created = doctor_client.post(
            _record_url(patient, "antecedents"), {"type": kind, "label": label}, format="json"
        )
        assert created.status_code == 201, created.data
        assert created.data["version"] == 1
        assert created.data["is_archived"] is False

    record = doctor_client.get(f"/api/patients/{patient.pk}/record")

    assert record.status_code == 200
    assert {
        kind: [a["label"] for a in rows] for kind, rows in record.data["antecedents"].items()
    } == {
        "medical": ["Diabète de type 2"],
        "surgical": ["Appendicectomie"],
        "family": ["Diabète chez la mère"],
        "habit": ["Tabagisme actif"],
    }
    listed = doctor_client.get(_record_url(patient, "antecedents"))
    assert listed.data["count"] == 4


def test_ef19_rejects_unknown_type_and_missing_label(
    doctor_client: APIClient, patient: Patient
) -> None:
    response = doctor_client.post(
        _record_url(patient, "antecedents"), {"type": "astrologique"}, format="json"
    )

    assert response.status_code == 400
    assert response.data["code"] == "validation_error"
    assert set(response.data["fields"]) == {"type", "label"}
    assert not Antecedent.objects.exists()


def test_ef19_database_refuses_an_unknown_antecedent_type(patient: Patient) -> None:
    with pytest.raises(IntegrityError):
        AntecedentFactory.create(patient=patient, type="astral")


# --- EF-20 allergies ------------------------------------------------------------------------


def test_ef20_allergy_structured_fields(doctor_client: APIClient, patient: Patient) -> None:
    response = doctor_client.post(_record_url(patient, "allergies"), ALLERGY, format="json")

    assert response.status_code == 201
    assert {key: response.data[key] for key in ALLERGY} == ALLERGY
    record = doctor_client.get(f"/api/patients/{patient.pk}/record")
    assert [a["substance"] for a in record.data["allergies"]] == ["Pénicilline"]


def test_ef20_allergy_requires_substance_type_and_severity(
    doctor_client: APIClient, patient: Patient
) -> None:
    response = doctor_client.post(
        _record_url(patient, "allergies"), {"severity": "terrible"}, format="json"
    )

    assert response.status_code == 400
    assert set(response.data["fields"]) == {"substance", "type", "severity"}


# --- EF-21 current treatments ---------------------------------------------------------------


def test_ef21_treatment_create_and_list(doctor_client: APIClient, patient: Patient) -> None:
    payload = {"medication": "Metformine 850 mg", "dosage": "1 cp matin et soir"}
    payload |= {"start_date": "2026-09-01", "end_date": "2026-12-31"}

    created = doctor_client.post(_record_url(patient, "treatments"), payload, format="json")

    assert created.status_code == 201
    listed = doctor_client.get(_record_url(patient, "treatments"))
    assert [(t["medication"], t["end_date"]) for t in listed.data["results"]] == [
        ("Metformine 850 mg", "2026-12-31")
    ]


def test_ef21_treatment_end_before_start_rejected(
    doctor_client: APIClient, patient: Patient
) -> None:
    payload = {"medication": "Amoxicilline", "start_date": "2026-09-10", "end_date": "2026-09-01"}

    response = doctor_client.post(_record_url(patient, "treatments"), payload, format="json")

    assert response.status_code == 400
    assert list(response.data["fields"]) == ["end_date"]
    assert not CurrentTreatment.objects.exists()


def test_ef21_treatment_update_checks_dates_against_the_stored_start(
    doctor_client: APIClient, patient: Patient
) -> None:
    treatment = CurrentTreatmentFactory.create(patient=patient)

    response = doctor_client.patch(
        f"/api/treatments/{treatment.pk}", {"end_date": "2025-01-01", "version": 1}, format="json"
    )

    assert response.status_code == 400
    assert list(response.data["fields"]) == ["end_date"]


def test_ef21_database_refuses_end_before_start(patient: Patient) -> None:
    import datetime

    with pytest.raises(IntegrityError):
        CurrentTreatmentFactory.create(
            patient=patient,
            start_date=datetime.date(2026, 5, 2),
            end_date=datetime.date(2026, 5, 1),
        )


# --- Edit, archive (RG-26, RG-27) -----------------------------------------------------------


def test_d05_record_lists_are_paginated_25_per_page(
    doctor_client: APIClient, patient: Patient
) -> None:
    AllergyFactory.create_batch(26, patient=patient)

    first = doctor_client.get(_record_url(patient, "allergies"))
    second = doctor_client.get(_record_url(patient, "allergies") + "?page=2")

    assert first.data["count"] == 26
    assert len(first.data["results"]) == 25
    assert first.data["next"] is not None
    assert len(second.data["results"]) == 1


def test_rg26_update_with_version_then_stale_version_returns_409(
    doctor_client: APIClient, patient: Patient
) -> None:
    allergy = AllergyFactory.create(patient=patient)
    url = f"/api/allergies/{allergy.pk}"

    first = doctor_client.patch(url, {"severity": "moderate", "version": 1}, format="json")
    stale = doctor_client.patch(url, {"severity": "mild", "version": 1}, format="json")

    assert first.status_code == 200
    assert first.data["severity"] == "moderate"
    assert first.data["version"] == 2
    assert stale.status_code == 409
    assert stale.data["code"] == "stale_version"


def test_rg26_update_without_version_is_refused(doctor_client: APIClient, patient: Patient) -> None:
    antecedent = AntecedentFactory.create(patient=patient)

    response = doctor_client.patch(
        f"/api/antecedents/{antecedent.pk}", {"label": "HTA"}, format="json"
    )

    assert response.status_code == 400
    assert "version" in response.data["fields"]


def test_rg27_archive_keeps_the_row_and_hides_it(
    doctor_client: APIClient, patient: Patient
) -> None:
    antecedent = AntecedentFactory.create(patient=patient)
    url = f"/api/antecedents/{antecedent.pk}"

    archived = doctor_client.post(f"{url}/archive", {"version": 1}, format="json")
    again = doctor_client.post(f"{url}/archive", {"version": 2}, format="json")
    edit = doctor_client.patch(url, {"label": "HTA", "version": 2}, format="json")

    assert archived.status_code == 200
    assert archived.data["is_archived"] is True
    assert again.status_code == 400
    assert again.data["code"] == "already_archived"
    assert edit.status_code == 400
    assert edit.data["code"] == "entry_archived"
    assert Antecedent.objects.filter(pk=antecedent.pk).exists()
    assert doctor_client.get(_record_url(patient, "antecedents")).data["results"] == []
    with_archived = doctor_client.get(
        _record_url(patient, "antecedents") + "?include_archived=true"
    )
    assert [a["id"] for a in with_archived.data["results"]] == [str(antecedent.pk)]


def test_rg27_no_delete_route(doctor_client: APIClient, patient: Patient) -> None:
    allergy = AllergyFactory.create(patient=patient)

    response = doctor_client.delete(f"/api/allergies/{allergy.pk}")

    assert response.status_code in (403, 405)
    assert Allergy.objects.filter(pk=allergy.pk).exists()


@pytest.mark.parametrize("status", [PatientStatus.ARCHIVED, PatientStatus.MERGED])
def test_ef16_ef17_record_of_a_read_only_patient_cannot_change(
    doctor_client: APIClient, status: str
) -> None:
    target = PatientFactory.create() if status == PatientStatus.MERGED else None
    patient = PatientFactory.create(status=status, merged_into=target)

    response = doctor_client.post(_record_url(patient, "allergies"), ALLERGY, format="json")

    assert response.status_code == 400
    assert response.data["code"] == f"patient_{status}"
    assert not Allergy.objects.exists()


def test_unknown_patient_or_entry_returns_404(doctor_client: APIClient) -> None:
    missing = "00000000-0000-4000-8000-000000000000"

    assert doctor_client.get(f"/api/patients/{missing}/record").status_code == 404
    assert doctor_client.get(f"/api/patients/{missing}/allergies").status_code == 404
    assert doctor_client.get(f"/api/allergies/{missing}").status_code == 404


# --- Audit (EF-57, D-13) --------------------------------------------------------------------


def test_ef57_opening_record_is_audited(
    doctor_client: APIClient, doctor: User, patient: Patient
) -> None:
    AllergyFactory.create(patient=patient)

    doctor_client.get(f"/api/patients/{patient.pk}/record")

    event = AuditEvent.objects.get(action=AuditAction.RECORD_OPEN)
    assert event.actor == doctor
    assert event.resource_type == "patients.patient"
    assert event.resource_id == str(patient.pk)
    assert event.details == {}


def test_d13_record_changes_are_audited_with_field_names_only(
    doctor_client: APIClient, patient: Patient
) -> None:
    created = doctor_client.post(_record_url(patient, "allergies"), ALLERGY, format="json")
    doctor_client.patch(
        f"/api/allergies/{created.data['id']}",
        {"reaction": "Choc anaphylactique", "version": 1},
        format="json",
    )

    events = AuditEvent.objects.filter(action=AuditAction.RECORD_UPDATE).order_by("id")
    assert [e.resource_type for e in events] == ["records.allergy", "records.allergy"]
    assert events[1].details == {"changes": [{"field": "reaction", "clinical": True}]}
    dumped = str([e.details for e in events])
    for value in ALLERGY.values():
        assert value not in dumped
    assert "Choc anaphylactique" not in dumped


# --- RG-30: doctor only ---------------------------------------------------------------------


def _record_requests(patient: Patient) -> list[tuple[str, str, dict[str, Any] | None]]:
    antecedent = AntecedentFactory.create(patient=patient)
    allergy = AllergyFactory.create(patient=patient)
    treatment = CurrentTreatmentFactory.create(patient=patient)
    document = AttachmentFactory.create(patient=patient)
    token, _expires = links.make_token(document.pk, document.author.pk)
    base = f"/api/patients/{patient.pk}"
    requests: list[tuple[str, str, dict[str, Any] | None]] = [
        ("get", f"{base}/record", None),
        ("get", f"{base}/timeline", None),
        ("get", f"{base}/vitals", None),
        ("get", f"{base}/export", None),
        ("get", f"{base}/export/pdf", None),
        ("get", f"{base}/attachments", None),
        ("post", f"{base}/attachments", {"title": "Bilan"}),
        ("post", f"/api/documents/{document.pk}/download-link", None),
        ("get", f"/api/documents/{document.pk}/download?token={token}", None),
        ("post", f"/api/documents/{document.pk}/archive", {"version": 1}),
    ]
    for kind, entry, payload in [
        ("antecedents", antecedent, {"type": "medical", "label": "HTA"}),
        ("allergies", allergy, ALLERGY),
        ("treatments", treatment, {"medication": "X", "start_date": "2026-01-01"}),
    ]:
        requests += [
            ("get", f"{base}/{kind}", None),
            ("post", f"{base}/{kind}", payload),
            ("get", f"/api/{kind}/{entry.pk}", None),
            ("patch", f"/api/{kind}/{entry.pk}", {"version": 1}),
            ("post", f"/api/{kind}/{entry.pk}/archive", {"version": 1}),
        ]
    return requests


@pytest.mark.parametrize("role", NON_DOCTOR_ROLES)
def test_rg30_non_doctor_gets_403_on_every_record_endpoint(
    client_for: Callable[[User], APIClient], patient: Patient, role: str
) -> None:
    client = client_for(UserFactory.create(role=role))

    for method, url, payload in _record_requests(patient):
        response = getattr(client, method)(url, payload, format="json")
        assert response.status_code == 403, (role, method, url)
        assert response.data["code"] == "permission_denied"

    assert not AuditEvent.objects.filter(action=AuditAction.RECORD_OPEN).exists()


def test_rg30_anonymous_gets_401(patient: Patient) -> None:
    assert APIClient().get(f"/api/patients/{patient.pk}/record").status_code == 401


# --- EF-16: a merge moves the medical record ------------------------------------------------


def test_ef16_merge_moves_record_lines_and_attachments(doctor: User) -> None:
    from patients.services import merge_patients

    kept = PatientFactory.create()
    duplicate = PatientFactory.create()
    lines = [
        AntecedentFactory.create(patient=duplicate),
        AllergyFactory.create(patient=duplicate),
        CurrentTreatmentFactory.create(patient=duplicate),
        AttachmentFactory.create(patient=duplicate),
    ]

    merge_patients(
        doctor,
        kept,
        duplicate,
        target_version=kept.version,
        source_version=duplicate.version,
        confirm=True,
    )

    for line in lines:
        line.refresh_from_db()
        assert line.patient_id == kept.pk, type(line).__name__  # type: ignore[attr-defined]
