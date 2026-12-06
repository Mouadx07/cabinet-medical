"""T-58 (ENF-11): the patients list reads its page off an index, and runs the per-patient
subqueries (next appointment, balance due) for the 25 rows of the page only."""

from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient

from accounts.models import Role
from accounts.tests.factories import UserFactory
from consultations.models import Consultation
from patients.models import Patient, PatientStatus
from patients.tests.factories import PatientFactory
from scheduling.tests.factories import AppointmentFactory, at, future_day

pytestmark = pytest.mark.django_db


@pytest.fixture
def api() -> APIClient:
    client = APIClient()
    client.force_authenticate(UserFactory.create(role=Role.SECRETAIRE))
    return client


@pytest.fixture
def patients() -> list[Patient]:
    rows = PatientFactory.create_batch(60)
    PatientFactory.create(status=PatientStatus.ARCHIVED)  # hidden by default (EF-17)
    return rows


def _pages(api: APIClient, **params: Any) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    page = 1
    while True:
        body = api.get("/api/patients", {**params, "page": page}).json()
        rows += body["results"]
        if not body["next"]:
            return rows
        page += 1


def test_enf11_patients_list_pages_keep_the_list_order_and_annotations(
    api: APIClient, patients: list[Patient]
) -> None:
    expected = list(
        Patient.objects.filter(status=PatientStatus.ACTIVE)
        .order_by("last_name", "first_name", "file_number")
        .values_list("id", flat=True)
    )
    booked = Patient.objects.get(pk=expected[40])  # on page 2
    appointment = AppointmentFactory.create(
        patient=booked, start=at(10, day=future_day()), end=at(10, 20, day=future_day())
    )

    rows = _pages(api)

    assert [row["id"] for row in rows] == [str(pk) for pk in expected]
    by_id = {row["id"]: row for row in rows}
    assert by_id[str(booked.pk)]["next_appointment_at"] is not None
    assert by_id[str(booked.pk)]["next_appointment_at"].startswith(
        appointment.start.strftime("%Y-%m-%d")
    )
    assert all(row["balance_due"] == "0.00" for row in rows)


def test_enf11_patients_list_orderings_are_kept(api: APIClient, patients: list[Patient]) -> None:
    expected = list(
        Patient.objects.filter(status=PatientStatus.ACTIVE)
        .order_by("-birth_date", "file_number", "id")
        .values_list("id", flat=True)
    )

    rows = _pages(api, ordering="-birth_date")

    assert [row["id"] for row in rows] == [str(pk) for pk in expected]


def test_enf11_patients_list_subqueries_run_for_the_page_rows_only(
    api: APIClient, patients: list[Patient]
) -> None:
    with CaptureQueriesContext(connection) as queries:
        response = api.get("/api/patients", {"page": 3})

    assert response.status_code == 200
    assert len(response.json()["results"]) == 10
    with_subqueries = [q["sql"] for q in queries if "scheduling_appointment" in q["sql"]]
    assert len(with_subqueries) == 1
    assert '"patients_patient"."id" IN' in with_subqueries[0]
    assert "OFFSET" not in with_subqueries[0]


def test_enf11_patients_list_order_has_a_matching_index() -> None:
    """The default order, behind the default filter (active files), is an index prefix."""
    indexes = {tuple(index.fields) for index in Patient._meta.indexes}

    assert ("status", *(Patient._meta.ordering or ())) in indexes


def test_enf11_consultations_list_order_has_a_matching_index() -> None:
    indexes = {tuple(index.fields) for index in Consultation._meta.indexes}

    assert ("-date", "-created_at") in indexes
