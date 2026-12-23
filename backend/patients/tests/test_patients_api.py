"""Patients API (EF-12 → EF-18, RG-05 → RG-07, RG-26, RG-27, RG-30, EF-57)."""

import re
from datetime import date, timedelta
from typing import Any

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from audit.models import AuditAction, AuditEvent
from patients.models import Patient, PatientStatus
from patients.tests.factories import PatientFactory
from patients.validators import oldest_birth_date
from tests_support.models import PatientLink

pytestmark = pytest.mark.django_db

ADMIN_FIELDS = {
    "id",
    "file_number",
    "last_name",
    "first_name",
    "sex",
    "birth_date",
    "age",
    "cin",
    "phone",
    "email",
    "address",
    "city",
    "emergency_contact_name",
    "emergency_contact_phone",
    "coverage_organism",
    "registration_number",
    "is_ald",
    "reminder_consent",
    "status",
    "merged_into",
    "next_appointment_at",
    "balance_due",  # « Solde dû », added by billing (T-40, D-46, D-54)
    "created_at",
    "updated_at",
    "version",
}


@pytest.fixture
def secretary() -> User:
    return UserFactory.create(role=Role.SECRETAIRE, first_name="Salma", last_name="Idrissi")


@pytest.fixture
def doctor() -> User:
    return UserFactory.create(role=Role.MEDECIN, first_name="Karim", last_name="Benali")


def client_for(user: User) -> APIClient:
    api = APIClient()
    api.force_authenticate(user)
    return api


@pytest.fixture
def client(secretary: User) -> APIClient:
    return client_for(secretary)


def new_patient(**overrides: Any) -> dict[str, Any]:
    return {
        "last_name": "Amrani",
        "first_name": "Youssef",
        "sex": "M",
        "birth_date": "1984-03-14",
        "phone": "06 12 34 56 78",
        **overrides,
    }


def create(client: APIClient, **overrides: Any) -> Any:
    return client.post("/api/patients", new_patient(**overrides), format="json")


# --- EF-12 creation, RG-07 file number ------------------------------------------------------


def test_ef12_create_patient_with_required_fields(client: APIClient, secretary: User) -> None:
    response = create(client, cin="be 123456", email="y.amrani@example.ma")

    assert response.status_code == 201, response.json()
    body = response.json()
    assert set(body) == ADMIN_FIELDS
    assert body["phone"] == "0612345678"
    assert body["cin"] == "BE123456"
    assert body["status"] == "active"
    assert body["version"] == 1
    patient = Patient.objects.get()
    assert patient.created_by == secretary


@pytest.mark.parametrize("missing", ["last_name", "first_name", "sex", "birth_date", "phone"])
def test_ef12_missing_required_field_returns_error_and_saves_nothing(
    client: APIClient, missing: str
) -> None:
    payload = new_patient()
    del payload[missing]

    response = client.post("/api/patients", payload, format="json")

    assert response.status_code == 400
    assert response.json()["code"] == "validation_error"
    assert missing in response.json()["fields"]
    assert not Patient.objects.exists()


def test_rg07_file_number_format_and_sequence(client: APIClient) -> None:
    year = timezone.localdate().year
    first = create(client).json()["file_number"]
    second = create(client, last_name="Tazi", birth_date="1990-01-01").json()["file_number"]

    assert first == f"P-{year}-00001"
    assert second == f"P-{year}-00002"
    assert re.fullmatch(r"P-\d{4}-\d{5}", first)


def test_rg07_file_number_never_changes(client: APIClient) -> None:
    body = create(client).json()

    response = client.patch(
        f"/api/patients/{body['id']}",
        {"file_number": "P-2000-99999", "city": "Rabat", "version": 1},
        format="json",
    )

    assert response.status_code == 200
    assert response.json()["file_number"] == body["file_number"]
    assert response.json()["city"] == "Rabat"


# --- RG-06 formats --------------------------------------------------------------------------


@pytest.mark.parametrize("cin", ["A1", "BE123456", "ab12"])
def test_rg06_valid_cin_is_accepted(client: APIClient, cin: str) -> None:
    assert create(client, cin=cin).status_code == 201


@pytest.mark.parametrize("cin", ["ABC123", "B1234567", "123456", "BE", "B-12345"])
def test_rg06_invalid_cin_is_rejected(client: APIClient, cin: str) -> None:
    response = create(client, cin=cin)

    assert response.status_code == 400
    assert "cin" in response.json()["fields"]


@pytest.mark.parametrize("phone", ["0612345678", "+212612345678", "0512345678", "07 12 34 56 78"])
def test_rg06_valid_phone_is_accepted(client: APIClient, phone: str) -> None:
    assert create(client, phone=phone).status_code == 201


@pytest.mark.parametrize("phone", ["0812345678", "061234567", "+33612345678", "06123456789"])
def test_rg06_invalid_phone_is_rejected(client: APIClient, phone: str) -> None:
    response = create(client, phone=phone)

    assert response.status_code == 400
    assert "phone" in response.json()["fields"]


def test_rg06_invalid_emergency_contact_phone_is_rejected(client: APIClient) -> None:
    response = create(client, emergency_contact_phone="12345")

    assert response.status_code == 400
    assert "emergency_contact_phone" in response.json()["fields"]


def test_rg06_birth_date_in_the_future_is_rejected(client: APIClient) -> None:
    tomorrow = timezone.localdate() + timedelta(days=1)

    response = create(client, birth_date=tomorrow.isoformat())

    assert response.status_code == 400
    assert "birth_date" in response.json()["fields"]


def test_rg06_birth_date_older_than_120_years_is_rejected(client: APIClient) -> None:
    limit = oldest_birth_date(timezone.localdate())

    too_old = create(client, birth_date=(limit - timedelta(days=1)).isoformat())
    just_ok = create(client, birth_date=limit.isoformat(), last_name="Centenaire")

    assert too_old.status_code == 400
    assert "birth_date" in too_old.json()["fields"]
    assert just_ok.status_code == 201


def test_rg06_birth_date_today_is_accepted(client: APIClient) -> None:
    assert create(client, birth_date=timezone.localdate().isoformat()).status_code == 201


def test_ef18_age_is_computed(client: APIClient) -> None:
    today = timezone.localdate()
    birth = date(today.year - 30, 1, 1)

    body = create(client, birth_date=birth.isoformat()).json()

    assert body["age"] == 30


# --- RG-05 / EF-13 duplicates ---------------------------------------------------------------


def test_rg05_existing_cin_blocks_creation(client: APIClient) -> None:
    existing = PatientFactory.create(cin="BE123456")

    response = create(client, cin="be123456", last_name="Autre")

    assert response.status_code == 400
    assert existing.file_number in response.json()["fields"]["cin"][0]
    assert Patient.objects.count() == 1


def test_rg05_existing_cin_blocks_update(client: APIClient) -> None:
    PatientFactory.create(cin="BE123456")
    other = PatientFactory.create()

    response = client.patch(
        f"/api/patients/{other.pk}", {"cin": "BE123456", "version": 1}, format="json"
    )

    assert response.status_code == 400
    assert "cin" in response.json()["fields"]


def test_rg05_several_patients_without_cin_are_allowed(client: APIClient) -> None:
    assert create(client, cin="").status_code == 201
    assert create(client, cin=None, last_name="Tazi").status_code == 201
    assert Patient.objects.filter(cin__isnull=True).count() == 2


def test_ef13_duplicate_check_by_cin(client: APIClient) -> None:
    existing = PatientFactory.create(cin="BE123456")

    response = client.post("/api/patients/duplicate-check", {"cin": "be123456"}, format="json")

    assert response.status_code == 200
    candidates = response.json()["candidates"]
    assert [c["patient"]["id"] for c in candidates] == [str(existing.pk)]
    assert candidates[0]["match"] == "cin"


def test_ef13_duplicate_check_by_identity_ignores_accents_and_case(client: APIClient) -> None:
    existing = PatientFactory.create(
        last_name="Bénali", first_name="Sarah", birth_date=date(1998, 6, 2)
    )
    PatientFactory.create(last_name="Bénali", first_name="Sarah", birth_date=date(1998, 6, 3))

    response = client.post(
        "/api/patients/duplicate-check",
        {"last_name": " BENALI ", "first_name": "sarah", "birth_date": "1998-06-02"},
        format="json",
    )

    candidates = response.json()["candidates"]
    assert [c["patient"]["id"] for c in candidates] == [str(existing.pk)]
    assert candidates[0]["match"] == "identity"
    assert set(candidates[0]["patient"]) == {
        "id",
        "file_number",
        "last_name",
        "first_name",
        "birth_date",
        "age",
        "status",
    }


def test_ef13_duplicate_check_excludes_the_edited_and_merged_files(client: APIClient) -> None:
    target = PatientFactory.create(last_name="Tazi", birth_date=date(1990, 5, 17))
    PatientFactory.create(
        last_name="Tazi",
        birth_date=date(1990, 5, 17),
        status=PatientStatus.MERGED,
        merged_into=target,
    )

    response = client.post(
        "/api/patients/duplicate-check",
        {
            "last_name": "Tazi",
            "first_name": "Amina",
            "birth_date": "1990-05-17",
            "exclude": str(target.pk),
        },
        format="json",
    )

    assert response.json()["candidates"] == []


def test_ef13_duplicate_check_lists_archived_files(client: APIClient) -> None:
    archived = PatientFactory.create(cin="AB1", status=PatientStatus.ARCHIVED)

    response = client.post("/api/patients/duplicate-check", {"cin": "AB1"}, format="json")

    assert response.json()["candidates"][0]["patient"]["status"] == "archived"
    assert response.json()["candidates"][0]["patient"]["id"] == str(archived.pk)


def test_rg05_same_identity_requires_a_justification(client: APIClient) -> None:
    existing = PatientFactory.create(
        last_name="Amrani", first_name="Youssef", birth_date=date(1984, 3, 14)
    )

    response = create(client, last_name="AMRANI", first_name="youssef")

    assert response.status_code == 400
    body = response.json()
    assert body["code"] == "duplicate_suspected"
    assert "duplicate_justification" in body["fields"]
    assert [c["patient"]["id"] for c in body["candidates"]] == [str(existing.pk)]
    assert Patient.objects.count() == 1


def test_rg05_blank_justification_is_not_enough(client: APIClient) -> None:
    PatientFactory.create(last_name="Amrani", first_name="Youssef", birth_date=date(1984, 3, 14))

    response = create(client, duplicate_justification="   ")

    assert response.status_code == 400
    assert response.json()["code"] == "duplicate_suspected"


def test_rg05_justified_creation_is_audited(client: APIClient, secretary: User) -> None:
    existing = PatientFactory.create(
        last_name="Amrani", first_name="Youssef", birth_date=date(1984, 3, 14)
    )

    response = create(client, duplicate_justification="Homonyme : père et fils, CIN différente")

    assert response.status_code == 201
    event = AuditEvent.objects.get(action=AuditAction.PATIENT_CREATE)
    assert event.actor == secretary
    assert event.resource_id == response.json()["id"]
    assert event.details == {
        "file_number": response.json()["file_number"],
        "duplicate_candidates": [str(existing.pk)],
        "duplicate_justification": "Homonyme : père et fils, CIN différente",
    }


def test_ef57_creation_without_duplicate_is_audited_without_identity(client: APIClient) -> None:
    body = create(client, cin="BE123456", email="y.amrani@example.ma").json()

    event = AuditEvent.objects.get(action=AuditAction.PATIENT_CREATE)
    assert event.resource_type == "patients.patient"
    assert event.details == {"file_number": body["file_number"]}
    flat = str(event.details)
    for value in ("Amrani", "Youssef", "BE123456", "0612345678", "example.ma"):
        assert value not in flat


# --- EF-14 search, EF-15 list ---------------------------------------------------------------


def _ids(response: Any) -> list[str]:
    return [row["id"] for row in response.json()["results"]]


def test_ef14_search_benali_finds_bénali(client: APIClient) -> None:
    benali = PatientFactory.create(last_name="Bénali", first_name="Sarah")
    PatientFactory.create(last_name="Tazi")

    response = client.get("/api/patients", {"search": "benali"})

    assert response.status_code == 200
    assert _ids(response) == [str(benali.pk)]


def test_ef14_search_is_case_and_accent_insensitive_both_ways(client: APIClient) -> None:
    patient = PatientFactory.create(last_name="El Fassi", first_name="Nadia")

    assert _ids(client.get("/api/patients", {"search": "FASSÏ"})) == [str(patient.pk)]
    assert _ids(client.get("/api/patients", {"search": "nadia el"})) == [str(patient.pk)]


@pytest.mark.parametrize(
    "term", ["0661220845", "06 61 22 08 45", "+212661220845", "ab12345", "P-1999", "Sarah Bénali"]
)
def test_ef14_search_by_phone_cin_file_number_and_names(client: APIClient, term: str) -> None:
    patient = PatientFactory.create(
        last_name="Bénali", first_name="Sarah", phone="+212661220845", cin="AB12345"
    )
    PatientFactory.create(last_name="Tazi", first_name="Omar", phone="0700000000", file_number="X")

    assert _ids(client.get("/api/patients", {"search": term})) == [str(patient.pk)]


def test_ef14_search_treats_like_wildcards_literally(client: APIClient) -> None:
    PatientFactory.create(last_name="Tazi")

    assert _ids(client.get("/api/patients", {"search": "%"})) == []
    assert _ids(client.get("/api/patients", {"search": "_"})) == []


def test_ef15_list_is_paginated_by_25(client: APIClient) -> None:
    PatientFactory.create_batch(30)

    response = client.get("/api/patients")

    assert response.json()["count"] == 30
    assert len(response.json()["results"]) == 25


def test_ef15_list_sorts_by_column(client: APIClient) -> None:
    b = PatientFactory.create(last_name="Bennani", birth_date=date(1970, 1, 1))
    a = PatientFactory.create(last_name="Alaoui", birth_date=date(2000, 1, 1))

    assert _ids(client.get("/api/patients")) == [str(a.pk), str(b.pk)]
    assert _ids(client.get("/api/patients", {"ordering": "-last_name"})) == [str(b.pk), str(a.pk)]
    assert _ids(client.get("/api/patients", {"ordering": "birth_date"})) == [str(b.pk), str(a.pk)]


def test_ef15_ef63_list_filters_by_status_and_coverage(client: APIClient) -> None:
    cnss = PatientFactory.create(coverage_organism="CNSS")
    PatientFactory.create(coverage_organism="CNOPS")
    archived = PatientFactory.create(coverage_organism="CNSS", status=PatientStatus.ARCHIVED)

    assert _ids(client.get("/api/patients", {"coverage_organism": "CNSS"})) == [str(cnss.pk)]
    archived_ids = _ids(
        client.get("/api/patients", {"status": "archived", "coverage_organism": "CNSS"})
    )
    assert archived_ids == [str(archived.pk)]
    assert client.get("/api/patients", {"status": "lost"}).status_code == 400


# --- EF-17 archive, RG-27 no delete, RG-26 versions -----------------------------------------


def test_ef17_archived_patient_is_hidden_by_default_and_restorable(client: APIClient) -> None:
    patient = PatientFactory.create(last_name="Bénali")

    archived = client.post(f"/api/patients/{patient.pk}/archive", {"version": 1}, format="json")

    assert archived.status_code == 200
    assert archived.json()["status"] == "archived"
    assert _ids(client.get("/api/patients", {"search": "benali"})) == []
    assert client.get(f"/api/patients/{patient.pk}").status_code == 200

    restored = client.post(f"/api/patients/{patient.pk}/restore", {"version": 2}, format="json")

    assert restored.status_code == 200
    assert restored.json()["status"] == "active"
    assert _ids(client.get("/api/patients", {"search": "benali"})) == [str(patient.pk)]


def test_ef17_archive_and_restore_are_audited(client: APIClient, secretary: User) -> None:
    patient = PatientFactory.create()

    client.post(f"/api/patients/{patient.pk}/archive", {"version": 1}, format="json")
    client.post(f"/api/patients/{patient.pk}/restore", {"version": 2}, format="json")

    archive = AuditEvent.objects.get(action=AuditAction.PATIENT_ARCHIVE)
    restore = AuditEvent.objects.get(action=AuditAction.PATIENT_RESTORE)
    assert archive.actor == restore.actor == secretary
    assert archive.details["changes"] == [{"field": "status", "old": "active", "new": "archived"}]
    assert restore.details["changes"] == [{"field": "status", "old": "archived", "new": "active"}]


def test_ef17_archived_patient_cannot_be_edited_nor_archived_again(client: APIClient) -> None:
    patient = PatientFactory.create(status=PatientStatus.ARCHIVED)

    edit = client.patch(f"/api/patients/{patient.pk}", {"city": "Fès", "version": 1}, format="json")
    again = client.post(f"/api/patients/{patient.pk}/archive", {"version": 1}, format="json")

    assert edit.status_code == 400
    assert edit.json()["code"] == "patient_archived"
    assert again.status_code == 400
    assert again.json()["code"] == "already_archived"


def test_ef17_only_an_archived_patient_can_be_restored(client: APIClient) -> None:
    patient = PatientFactory.create()

    response = client.post(f"/api/patients/{patient.pk}/restore", {"version": 1}, format="json")

    assert response.status_code == 400
    assert response.json()["code"] == "not_archived"


@pytest.mark.parametrize("method", ["delete", "put"])
def test_rg27_patient_cannot_be_deleted_nor_replaced(client: APIClient, method: str) -> None:
    patient = PatientFactory.create()

    response = getattr(client, method)(f"/api/patients/{patient.pk}", {}, format="json")

    # Unrouted methods are refused (403 by the deny-by-default matrix check, before DRF's 405).
    assert response.status_code in (403, 405)
    assert Patient.objects.filter(pk=patient.pk).exists()


def test_rg26_update_with_stale_version_returns_409(client: APIClient) -> None:
    patient = PatientFactory.create()
    client.patch(f"/api/patients/{patient.pk}", {"city": "Rabat", "version": 1}, format="json")

    response = client.patch(
        f"/api/patients/{patient.pk}", {"city": "Fès", "version": 1}, format="json"
    )

    assert response.status_code == 409
    assert response.json()["code"] == "stale_version"
    assert response.json()["modified_by"] == "Salma Idrissi"


@pytest.mark.parametrize("path", ["archive", "restore"])
def test_rg26_archive_and_restore_with_stale_version_return_409(
    client: APIClient, path: str
) -> None:
    status = PatientStatus.ACTIVE if path == "archive" else PatientStatus.ARCHIVED
    patient = PatientFactory.create(status=status)

    response = client.post(f"/api/patients/{patient.pk}/{path}", {"version": 7}, format="json")

    assert response.status_code == 409


def test_rg26_update_without_version_is_rejected(client: APIClient) -> None:
    patient = PatientFactory.create()

    response = client.patch(f"/api/patients/{patient.pk}", {"city": "Rabat"}, format="json")

    assert response.status_code == 400
    assert "version" in response.json()["fields"]


def test_ef57_update_is_audited_with_old_and_new_values(client: APIClient) -> None:
    patient = PatientFactory.create(phone="0612345000")

    client.patch(
        f"/api/patients/{patient.pk}", {"phone": "06 12 34 56 78", "version": 1}, format="json"
    )

    event = AuditEvent.objects.get(action=AuditAction.PATIENT_UPDATE)
    assert event.details["changes"] == [
        {"field": "phone", "old": "0612345000", "new": "0612345678"}
    ]


def test_d12_patient_chatter_shows_tracked_changes(client: APIClient) -> None:
    patient = PatientFactory.create()
    client.patch(f"/api/patients/{patient.pk}", {"city": "Rabat", "version": 1}, format="json")
    client.post(f"/api/chatter/patient/{patient.pk}", {"text": "Rappeler"}, format="json")

    response = client.get(f"/api/chatter/patient/{patient.pk}")

    assert response.status_code == 200
    kinds = [entry["kind"] for entry in response.json()["results"]]
    assert sorted(kinds) == ["change", "note"]


@pytest.mark.parametrize(
    "path",
    [
        "/api/patients/",
        "/api/patients/duplicate-check/",
        "/api/patients/{id}/",
        "/api/patients/{id}/counts/",
    ],
)
def test_patient_urls_with_trailing_slash_return_404(client: APIClient, path: str) -> None:
    patient = PatientFactory.create()

    response = client.get(path.format(id=patient.pk))

    assert response.status_code == 404


# --- EF-16 merge ----------------------------------------------------------------------------


def merge(client: APIClient, target: Patient, source: Patient, **overrides: Any) -> Any:
    payload = {
        "source_id": str(source.pk),
        "source_version": source.version,
        "version": target.version,
        "confirm": True,
        **overrides,
    }
    return client.post(f"/api/patients/{target.pk}/merge", payload, format="json")


def test_ef16_merge_moves_all_relations(client: APIClient) -> None:
    target = PatientFactory.create()
    source = PatientFactory.create()
    other = PatientFactory.create()
    PatientLink.objects.create(patient=target, label="déjà là")
    moved = [PatientLink.objects.create(patient=source, label=f"lien {n}") for n in range(3)]
    untouched = PatientLink.objects.create(patient=other, label="autre patient")

    response = merge(client, target, source)

    assert response.status_code == 200, response.json()
    assert PatientLink.objects.filter(patient=target).count() == 4
    assert not PatientLink.objects.filter(patient=source).exists()
    for link in moved:
        link.refresh_from_db()
        assert link.version == 2  # a form opened before the merge gets a 409 (RG-26)
    untouched.refresh_from_db()
    assert untouched.patient == other
    assert untouched.version == 1


def test_ef16_merge_marks_source_and_audits_both_files(client: APIClient, secretary: User) -> None:
    target = PatientFactory.create()
    source = PatientFactory.create(last_name="Doublon")
    PatientLink.objects.create(patient=source, label="rdv")

    response = merge(client, target, source)

    assert response.json()["id"] == str(target.pk)
    source.refresh_from_db()
    assert source.status == PatientStatus.MERGED
    assert source.merged_into == target
    events = AuditEvent.objects.filter(action=AuditAction.PATIENT_MERGE)
    assert {e.resource_id for e in events} == {str(target.pk), str(source.pk)}
    target_event = events.get(resource_id=str(target.pk))
    assert target_event.actor == secretary
    assert target_event.details == {
        "source_id": str(source.pk),
        "source_file_number": source.file_number,
        "target_id": str(target.pk),
        "target_file_number": target.file_number,
        "moved": {"tests_support.patientlink": 1},
    }
    assert "Doublon" not in str(target_event.details)


def test_ef16_merged_file_is_hidden_and_read_only(client: APIClient) -> None:
    target = PatientFactory.create(last_name="Alaoui")
    source = PatientFactory.create(last_name="Alaoui")
    merge(client, target, source)

    listed = _ids(client.get("/api/patients", {"search": "alaoui"}))
    detail = client.get(f"/api/patients/{source.pk}")
    edit = client.patch(f"/api/patients/{source.pk}", {"city": "Fès", "version": 2}, format="json")
    archive = client.post(f"/api/patients/{source.pk}/archive", {"version": 2}, format="json")

    assert listed == [str(target.pk)]
    assert detail.json()["merged_into"] == str(target.pk)
    assert edit.status_code == 400
    assert edit.json()["code"] == "patient_merged"
    assert target.file_number in edit.json()["message"]
    assert archive.json()["code"] == "patient_merged"


def test_ef16_merge_requires_explicit_confirmation(client: APIClient) -> None:
    target, source = PatientFactory.create(), PatientFactory.create()

    response = merge(client, target, source, confirm=False)

    assert response.status_code == 400
    assert response.json()["code"] == "merge_not_confirmed"
    source.refresh_from_db()
    assert source.status == PatientStatus.ACTIVE


def test_ef16_merge_refuses_the_same_file(client: APIClient) -> None:
    patient = PatientFactory.create()

    response = merge(client, patient, patient)

    assert response.json()["code"] == "merge_same_patient"


def test_ef16_merge_refuses_an_already_merged_source(client: APIClient) -> None:
    first = PatientFactory.create()
    source = PatientFactory.create(status=PatientStatus.MERGED, merged_into=first)
    target = PatientFactory.create()

    response = merge(client, target, source)

    assert response.json()["code"] == "already_merged"


def test_ef16_merge_refuses_an_archived_target(client: APIClient) -> None:
    target = PatientFactory.create(status=PatientStatus.ARCHIVED)
    source = PatientFactory.create()

    response = merge(client, target, source)

    assert response.json()["code"] == "merge_target_not_active"


def test_ef16_merge_accepts_an_archived_source(client: APIClient) -> None:
    target = PatientFactory.create()
    source = PatientFactory.create(status=PatientStatus.ARCHIVED)

    assert merge(client, target, source).status_code == 200


@pytest.mark.parametrize("stale", ["version", "source_version"])
def test_ef16_merge_with_stale_version_returns_409_and_moves_nothing(
    client: APIClient, stale: str
) -> None:
    target, source = PatientFactory.create(), PatientFactory.create()
    link = PatientLink.objects.create(patient=source, label="rdv")

    response = merge(client, target, source, **{stale: 9})

    assert response.status_code == 409
    link.refresh_from_db()
    assert link.patient == source


def test_ef16_merge_with_unknown_source_returns_404(client: APIClient) -> None:
    target = PatientFactory.create()

    response = client.post(
        f"/api/patients/{target.pk}/merge",
        {
            "source_id": "00000000-0000-0000-0000-000000000000",
            "source_version": 1,
            "version": 1,
            "confirm": True,
        },
        format="json",
    )

    assert response.status_code == 404


# --- EF-18 counts, RG-30 field filtering ----------------------------------------------------


def test_ef18_counts_for_the_doctor(doctor: User) -> None:
    patient = PatientFactory.create()

    response = client_for(doctor).get(f"/api/patients/{patient.pk}/counts")

    assert response.status_code == 200
    assert response.json() == {
        "appointments": 0,
        "consultations": 0,
        "documents": 0,
        "invoices": 0,
    }


def test_rg30_secretary_sees_no_clinical_fields(client: APIClient, doctor: User) -> None:
    patient = PatientFactory.create(is_ald=True, coverage_organism="CNSS")

    as_secretary = client.get(f"/api/patients/{patient.pk}").json()
    as_doctor = client_for(doctor).get(f"/api/patients/{patient.pk}").json()
    counts = client.get(f"/api/patients/{patient.pk}/counts").json()

    # D-11: the patient file is administrative only (ALD and coverage are not clinical).
    assert set(as_secretary) == ADMIN_FIELDS == set(as_doctor)
    assert as_secretary["is_ald"] is True
    # Consultations and documents are clinical: the keys are absent, not null.
    assert counts == {"appointments": 0, "invoices": 0}


def test_ef16_merge_moves_cin_to_kept_file(client: APIClient) -> None:
    target = PatientFactory.create(cin=None)
    source = PatientFactory.create(cin="BE123456")

    response = merge(client, target, source)

    assert response.status_code == 200
    assert response.json()["cin"] == "BE123456"
    assert response.json()["version"] == 2
    source.refresh_from_db()
    assert source.cin is None
    event = AuditEvent.objects.get(action=AuditAction.PATIENT_MERGE, resource_id=str(target.pk))
    assert event.details["changes"] == [{"field": "cin", "old": None, "new": "BE123456"}]
    chatter = client.get(f"/api/chatter/patient/{target.pk}").json()["results"]
    assert [entry["changes"][0]["field"] for entry in chatter] == ["cin"]
    check = client.post("/api/patients/duplicate-check", {"cin": "BE123456"}, format="json")
    assert [c["patient"]["id"] for c in check.json()["candidates"]] == [str(target.pk)]


def test_ef16_merge_keeps_the_cin_of_the_kept_file(client: APIClient) -> None:
    target = PatientFactory.create(cin="BE123456")
    source = PatientFactory.create(cin=None)

    response = merge(client, target, source)

    assert response.json()["cin"] == "BE123456"
    assert response.json()["version"] == 1


def test_rg05_merge_of_files_with_different_cins_is_refused(client: APIClient) -> None:
    target = PatientFactory.create(cin="BE123456")
    source = PatientFactory.create(cin="AB1")
    link = PatientLink.objects.create(patient=source, label="rdv")

    response = merge(client, target, source)

    assert response.status_code == 400
    assert response.json()["code"] == "merge_cin_conflict"
    link.refresh_from_db()
    assert link.patient == source


@pytest.mark.parametrize("term", ["1999-00042", "P-1999-00042", "p-1999-00042"])
def test_ef14_search_by_file_number_with_or_without_prefix(client: APIClient, term: str) -> None:
    patient = PatientFactory.create(file_number="P-1999-00042")
    PatientFactory.create(file_number="P-1999-00043")

    assert _ids(client.get("/api/patients", {"search": term})) == [str(patient.pk)]
