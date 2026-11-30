"""T-11: chatter feed — tracked changes + internal notes, no attachments (D-07, D-12, D-13)."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from django.core.exceptions import ImproperlyConfigured
from rest_framework.test import APIClient

from accounts.models import Role
from accounts.tests.factories import UserFactory
from audit.models import AuditAction, AuditEvent, AuditResult, InternalNote
from audit.views import chatter_route
from common.locking import update_with_version
from tests_support.factories import MemoFactory, PersonFactory

pytestmark = pytest.mark.django_db


def _client(role: str):
    user = UserFactory.create(role=role)
    client = APIClient()
    client.force_authenticate(user)
    return client, user


def test_d07_chatter_feed_merges_changes_and_notes_no_attachments():
    client, secretary = _client(Role.SECRETAIRE)
    person = PersonFactory.create(phone="0612345678")
    update_with_version(
        person, 1, secretary, audit_action=AuditAction.PATIENT_UPDATE, phone="0700000000"
    )
    client.post(f"/api/chatter/person/{person.pk}", {"text": "Rappeler demain"}, format="json")

    response = client.get(f"/api/chatter/person/{person.pk}")

    assert response.status_code == 200
    body = response.json()
    assert body["next_cursor"] is None
    note, change = body["results"]
    assert note["kind"] == "note"
    assert note["text"] == "Rappeler demain"
    assert note["author"] == {"id": str(secretary.pk), "name": secretary.get_full_name()}
    assert change["kind"] == "change"
    assert change["action"] == "patient.update"
    assert change["changes"] == [
        {"field": "phone", "label": "phone", "old": "0612345678", "new": "0700000000"}
    ]
    assert all("attachment" not in key for entry in body["results"] for key in entry)


def test_d07_feed_ignores_other_records_and_events_without_changes():
    client, _ = _client(Role.MEDECIN)
    person, other = PersonFactory.create(), PersonFactory.create()
    AuditEvent.objects.create(
        action=AuditAction.RECORD_OPEN,
        result=AuditResult.SUCCESS,
        resource_type="tests_support.person",
        resource_id=str(person.pk),
    )
    InternalNote.objects.create(
        author=UserFactory.create(),
        resource_type="tests_support.person",
        resource_id=str(other.pk),
        text="Autre",
    )

    assert client.get(f"/api/chatter/person/{person.pk}").json()["results"] == []


def test_rg30_chatter_hides_clinical_changes_from_secretary():
    doctor = UserFactory.create(role=Role.MEDECIN)
    memo = MemoFactory.create(doctor=doctor, title="Suivi", diagnosis="Angine")
    update_with_version(
        memo, 1, doctor, audit_action=AuditAction.RECORD_UPDATE, title="Revue", diagnosis="Otite"
    )
    update_with_version(memo, 2, doctor, audit_action=AuditAction.RECORD_UPDATE, diagnosis="Rhume")
    secretary_client, _ = _client(Role.SECRETAIRE)
    doctor_client = APIClient()
    doctor_client.force_authenticate(doctor)

    seen_by_secretary = secretary_client.get(f"/api/chatter/memo/{memo.pk}").json()["results"]
    seen_by_doctor = doctor_client.get(f"/api/chatter/memo/{memo.pk}").json()["results"]

    assert [entry["changes"] for entry in seen_by_secretary] == [
        [{"field": "title", "label": "title", "old": "Suivi", "new": "Revue"}]
    ]
    assert seen_by_doctor[0]["changes"] == [
        {"field": "diagnosis", "label": "diagnosis", "clinical": True}
    ]
    assert "Rhume" not in str(seen_by_doctor)


def test_d12_secretary_can_add_note():
    client, secretary = _client(Role.SECRETAIRE)
    person = PersonFactory.create()

    response = client.post(
        f"/api/chatter/person/{person.pk}", {"text": "  Carte AMO à apporter  "}, format="json"
    )

    assert response.status_code == 201
    assert response.json()["kind"] == "note"
    note = InternalNote.objects.get()
    assert note.author == secretary
    assert note.text == "Carte AMO à apporter"
    assert note.resource_type == "tests_support.person"
    assert note.resource_id == str(person.pk)


@pytest.mark.parametrize("text", ["", "   ", "x" * 2001])
def test_d12_note_empty_or_over_2000_chars_returns_400(text):
    client, _ = _client(Role.MEDECIN)
    person = PersonFactory.create()

    response = client.post(f"/api/chatter/person/{person.pk}", {"text": text}, format="json")

    assert response.status_code == 400
    assert response.json()["code"] == "validation_error"
    assert "text" in response.json()["fields"]
    assert InternalNote.objects.count() == 0


def test_d12_note_of_2000_chars_is_accepted():
    client, _ = _client(Role.MEDECIN)
    person = PersonFactory.create()

    response = client.post(f"/api/chatter/person/{person.pk}", {"text": "x" * 2000}, format="json")

    assert response.status_code == 201


@pytest.mark.parametrize("role", [Role.RESPONSABLE, Role.ADMIN])
def test_d12_roles_without_patient_access_get_403(role):
    client, _ = _client(role)
    person = PersonFactory.create()

    assert client.get(f"/api/chatter/person/{person.pk}").status_code == 403
    response = client.post(f"/api/chatter/person/{person.pk}", {"text": "Note"}, format="json")
    assert response.status_code == 403


def test_ef59_chatter_unknown_target_or_object_returns_404():
    client, _ = _client(Role.MEDECIN)
    person = PersonFactory.create()

    for url in (f"/api/chatter/inconnu/{person.pk}", f"/api/chatter/person/{uuid.uuid4()}"):
        assert client.get(url).status_code == 404
        response = client.post(url, {"text": "Note"}, format="json")
        assert response.status_code == 404
        assert response.json()["code"] == "not_found"
    assert client.get(f"/api/chatter/person/{person.pk}/").status_code == 404


def test_d05_chatter_paginates_25_with_before_cursor():
    client, _ = _client(Role.MEDECIN)
    person = PersonFactory.create()
    author = UserFactory.create()
    start = datetime(2026, 11, 1, 8, 0, tzinfo=UTC)
    for i in range(20):
        InternalNote.objects.create(
            author=author,
            resource_type="tests_support.person",
            resource_id=str(person.pk),
            text=f"Note {i}",
            created_at=start + timedelta(minutes=2 * i),
        )
    for i in range(15):
        AuditEvent.objects.create(
            action=AuditAction.PATIENT_UPDATE,
            result=AuditResult.SUCCESS,
            resource_type="tests_support.person",
            resource_id=str(person.pk),
            created_at=start + timedelta(minutes=2 * i + 1),
            details={"changes": [{"field": "phone", "old": str(i), "new": str(i + 1)}]},
        )
    url = f"/api/chatter/person/{person.pk}"

    first = client.get(url).json()
    second = client.get(url, {"cursor": first["next_cursor"]}).json()

    assert len(first["results"]) == 25
    assert len(second["results"]) == 10
    assert second["next_cursor"] is None
    dates = [entry["created_at"] for entry in first["results"] + second["results"]]
    assert dates == sorted(dates, reverse=True)
    assert len({entry["id"] for entry in first["results"] + second["results"]}) == 35


@pytest.mark.parametrize(
    "cursor",
    [
        "hier",
        "2026-11-01T08:00:00|note|0b6f8f4e-3d2a-4c55-9a51-1f9a1c1e2b3c",  # naive time
        "2026-11-01T08:00:00+00:00|piece|1",
        "2026-11-01T08:00:00+00:00|change|abc",
        "2026-11-01T08:00:00+00:00|note|pas-un-uuid",
    ],
)
def test_d05_invalid_cursor_returns_400(cursor):
    client, _ = _client(Role.MEDECIN)
    person = PersonFactory.create()

    response = client.get(f"/api/chatter/person/{person.pk}", {"cursor": cursor})

    assert response.status_code == 400
    assert "cursor" in response.json()["fields"]


def test_d12_chatter_route_declares_its_matrix_actions():
    pattern = chatter_route(
        "person", "tests_support.person", view="patients.view", note="patients.manage"
    )

    view_class = getattr(pattern.callback, "cls")  # noqa: B009
    assert str(pattern.pattern) == "api/chatter/person/<uuid:object_id>"
    assert view_class.permission_actions == {"get": "patients.view", "post": "patients.manage"}


def test_d12_chatter_route_with_unknown_action_or_model_fails():
    with pytest.raises(ImproperlyConfigured):
        chatter_route("gadget", "tests_support.gadget", view="nope.view", note="patients.manage")
    with pytest.raises(LookupError):
        chatter_route("ghost", "tests_support.ghost", view="patients.view", note="patients.manage")


@pytest.mark.parametrize(("notes", "changes"), [(20, 12), (30, 3)])
def test_d05_chatter_cursor_keeps_entries_sharing_a_timestamp(notes, changes):
    # (20, 12): page 1 ends on a change; (30, 3): it ends on a note.
    client, _ = _client(Role.MEDECIN)
    person = PersonFactory.create()
    author = UserFactory.create()
    same = datetime(2026, 11, 1, 8, 0, tzinfo=UTC)
    for i in range(notes):
        InternalNote.objects.create(
            author=author,
            resource_type="tests_support.person",
            resource_id=str(person.pk),
            text=f"Note {i}",
            created_at=same,
        )
    for i in range(changes):
        AuditEvent.objects.create(
            action=AuditAction.PATIENT_UPDATE,
            result=AuditResult.SUCCESS,
            resource_type="tests_support.person",
            resource_id=str(person.pk),
            created_at=same,
            details={"changes": [{"field": "phone", "old": str(i), "new": str(i + 1)}]},
        )
    url = f"/api/chatter/person/{person.pk}"

    first = client.get(url).json()
    second = client.get(url, {"cursor": first["next_cursor"]}).json()

    ids = [entry["id"] for entry in first["results"] + second["results"]]
    assert len(first["results"]) == 25
    assert second["next_cursor"] is None
    assert len(ids) == len(set(ids)) == notes + changes
