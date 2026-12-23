"""T-11: audit log API — list, filters, CSV export, read-only (EF-57, EF-58, EF-59)."""

import csv
import io
from datetime import UTC, datetime

import pytest
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from audit.models import AuditAction, AuditEvent, AuditResult

pytestmark = pytest.mark.django_db

URL = "/api/audit/events"
EXPORT_URL = "/api/audit/events/export"


def _client(role: str) -> tuple[APIClient, object]:
    user = UserFactory.create(role=role)
    client = APIClient()
    client.force_authenticate(user)
    return client, user


def _event(**fields) -> AuditEvent:
    defaults = {"action": AuditAction.PATIENT_CREATE, "result": AuditResult.SUCCESS}
    return AuditEvent.objects.create(**{**defaults, **fields})


def _csv(response) -> list[list[str]]:
    body = b"".join(response.streaming_content).decode("utf-8")
    assert body.startswith("﻿")
    return list(csv.reader(io.StringIO(body[1:]), delimiter=";"))


@pytest.mark.parametrize("role", [Role.SECRETAIRE, Role.MEDECIN])
def test_ef59_secretary_and_doctor_get_403_on_audit_list(role):
    client, _ = _client(role)

    assert client.get(URL).status_code == 403
    assert client.get(EXPORT_URL).status_code == 403


@pytest.mark.parametrize("role", [Role.RESPONSABLE, Role.ADMIN])
def test_ef59_responsable_and_admin_read_the_log_newest_first(role):
    client, _ = _client(role)
    old = _event(created_at=datetime(2026, 11, 1, 9, 0, tzinfo=UTC))
    new = _event(created_at=datetime(2026, 11, 2, 9, 0, tzinfo=UTC))

    response = client.get(URL)

    assert response.status_code == 200
    ids = [row["id"] for row in response.json()["results"]]
    assert ids == [new.pk, old.pk]
    assert response.json()["results"][0]["action_label"] == "Création de patient"


def test_ef59_filters_by_actor_action_resource_result_period():
    client, _ = _client(Role.RESPONSABLE)
    alice = UserFactory.create(role=Role.SECRETAIRE)
    target = _event(
        actor=alice,
        action=AuditAction.PATIENT_ARCHIVE,
        resource_type="patients.patient",
        resource_id="abc",
        result=AuditResult.SUCCESS,
        created_at=datetime(2026, 11, 15, 12, 0, tzinfo=UTC),
    )
    _event(
        actor=alice,
        action=AuditAction.PATIENT_ARCHIVE,
        created_at=datetime(2026, 11, 5, 12, 0, tzinfo=UTC),
    )
    _event(actor=alice, action=AuditAction.LOGIN_FAILURE, result=AuditResult.FAILURE)
    _event(action=AuditAction.PATIENT_ARCHIVE, created_at=datetime(2026, 11, 15, 12, 0, tzinfo=UTC))

    query = {
        "actor": str(alice.pk),
        "action": "patient.archive",
        "resource_type": "patients.patient",
        "resource_id": "abc",
        "result": "success",
        "date_from": "2026-11-10",
        "date_to": "2026-11-15",
    }
    response = client.get(URL, query)

    assert response.status_code == 200
    assert [row["id"] for row in response.json()["results"]] == [target.pk]
    assert response.json()["results"][0]["actor"] == {
        "id": str(alice.pk),
        "name": alice.get_full_name(),
    }


@pytest.mark.parametrize(
    ("param", "value"), [("actor", "pas-un-uuid"), ("date_from", "2026-13-45"), ("action", "x")]
)
def test_ef59_invalid_filter_returns_400(param, value):
    client, _ = _client(Role.ADMIN)

    for url in (URL, EXPORT_URL):
        response = client.get(url, {param: value})
        assert response.status_code == 400
        assert response.json()["code"] == "validation_error"
        assert param in response.json()["fields"]


def test_ef59_list_is_paginated_by_25():
    client, _ = _client(Role.ADMIN)
    for _ in range(30):
        _event()

    body = client.get(URL).json()

    assert body["count"] == 30
    assert len(body["results"]) == 25


@pytest.mark.parametrize("method", ["post", "put", "patch", "delete"])
def test_ef58_audit_api_offers_no_write(method):
    client, _ = _client(Role.ADMIN)
    event = _event()

    for url in (URL, EXPORT_URL, f"{URL}/{event.pk}"):
        response = getattr(client, method)(url, {"result": "failure"}, format="json")
        assert response.status_code in (403, 404, 405)

    event.refresh_from_db()
    assert event.result == AuditResult.SUCCESS
    assert AuditEvent.objects.count() == 1


def test_ef59_csv_export_contains_filtered_rows():
    client, _ = _client(Role.RESPONSABLE)
    alice = UserFactory.create(role=Role.SECRETAIRE, first_name="Alice", last_name="Benali")
    created_at = datetime(2026, 11, 20, 8, 30, tzinfo=UTC)
    _event(
        actor=alice,
        actor_role=Role.SECRETAIRE,
        action=AuditAction.LOGIN_FAILURE,
        result=AuditResult.FAILURE,
        resource_type="accounts.user",
        resource_id=str(alice.pk),
        ip="203.0.113.7",
        created_at=created_at,
        details={"reason": "invalid_credentials"},
    )
    _event(action=AuditAction.PATIENT_CREATE)

    response = client.get(EXPORT_URL, {"action": "login.failure"})

    assert response.status_code == 200
    assert response["Content-Type"] == "text/csv; charset=utf-8"
    assert response["Content-Disposition"].startswith('attachment; filename="journal-audit-')
    rows = _csv(response)
    assert rows[0][0] == "Horodatage"
    assert rows[1:] == [
        [
            f"{timezone.localtime(created_at):%d/%m/%Y %H:%M:%S}",  # Africa/Casablanca
            "Alice Benali",
            "SECRETAIRE",
            "Connexion échouée",
            "accounts.user",
            str(alice.pk),
            "203.0.113.7",
            "Échec",
            "",
            '{"reason": "invalid_credentials"}',
        ]
    ]


def test_ef59_csv_export_accepts_text_csv():
    client, _ = _client(Role.ADMIN)

    response = client.get(EXPORT_URL, HTTP_ACCEPT="text/csv")

    assert response.status_code == 200
    assert _csv(response)[0][0] == "Horodatage"


def test_ef59_csv_export_neutralizes_formula_cells():
    client, _ = _client(Role.ADMIN)
    _event(
        action=AuditAction.PATIENT_UPDATE, resource_type='=HYPERLINK("http://x")', resource_id="+1"
    )

    rows = _csv(client.get(EXPORT_URL, {"action": "patient.update"}))

    assert rows[1][4] == '\'=HYPERLINK("http://x")'
    assert rows[1][5] == "'+1"


def test_ef57_export_is_audited_with_filters_only():
    client, user = _client(Role.RESPONSABLE)

    response = client.get(EXPORT_URL, {"action": "login.failure", "date_from": "2026-11-01"})
    _csv(response)

    event = AuditEvent.objects.get(action=AuditAction.DATA_EXPORT)
    assert event.actor == user
    assert event.actor_role == Role.RESPONSABLE
    assert event.resource_type == "audit.auditevent"
    assert event.details == {
        "format": "csv",
        "filters": {"action": "login.failure", "date_from": "2026-11-01"},
    }


@override_settings(TRUSTED_PROXIES=["127.0.0.1"])
def test_d22_audit_event_records_real_ip_and_request_id():
    client, _ = _client(Role.ADMIN)

    client.get(EXPORT_URL, HTTP_X_REAL_IP="198.51.100.4", HTTP_X_REQUEST_ID="req-12345678")

    event = AuditEvent.objects.get(action=AuditAction.DATA_EXPORT)
    assert event.ip == "198.51.100.4"
    assert event.request_id == "req-12345678"


FACETS_URL = "/api/audit/facets"


@pytest.mark.parametrize("role", [Role.RESPONSABLE, Role.ADMIN])
def test_ef59_facets_list_every_account_and_the_logged_resource_types(role):
    client, viewer = _client(role)
    assert isinstance(viewer, User)
    gone = UserFactory.create(
        role=Role.SECRETAIRE, first_name="Zineb", last_name="Amrani", is_active=False
    )
    _event(resource_type="patients.patient")
    _event(resource_type="patients.patient")
    _event(resource_type="cash_closing")
    _event(resource_type="legacy.thing")
    _event(resource_type="")

    response = client.get(FACETS_URL)

    assert response.status_code == 200
    body = response.json()
    actors = {row["id"]: row for row in body["actors"]}
    assert set(actors) >= {str(viewer.pk), str(gone.pk)}
    assert actors[str(gone.pk)] == {
        "id": str(gone.pk),
        "name": "Zineb Amrani",
        "roles": ["SECRETAIRE"],
        "is_active": False,
    }
    assert body["resource_types"] == [
        {"value": "cash_closing", "label": "Clôture de caisse"},
        {"value": "legacy.thing", "label": "legacy.thing"},
        {"value": "patients.patient", "label": "Patient"},
    ]


@pytest.mark.parametrize("role", [Role.SECRETAIRE, Role.MEDECIN])
def test_ef59_facets_are_refused_to_secretary_and_doctor(role):
    client, _ = _client(role)

    response = client.get(FACETS_URL)

    assert response.status_code == 403
    assert "actors" not in response.json()


def test_ef59_facets_need_authentication():
    assert APIClient().get(FACETS_URL).status_code == 401
