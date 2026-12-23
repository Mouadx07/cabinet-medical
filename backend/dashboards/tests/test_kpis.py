"""Dashboards app: §5.9 indicators against the reference dataset (CA-09, écart 0), periods,
filters, role dashboards (EF-52 → EF-55) and the CSV export (EF-54, EF-57).

The dataset and every expected value are described in `conftest.py`.
"""

import csv
import io
import uuid
from datetime import date
from typing import Any

import pytest
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from audit.models import AuditAction, AuditEvent
from dashboards import kpis
from dashboards.kpis import PeriodKey
from dashboards.tests.conftest import TODAY, Reference

pytestmark = pytest.mark.django_db

ACTIVITY = "/api/dashboards/activity"
EXPORT = "/api/dashboards/activity/export"

# Manager dashboard, period « month » (01/06 → 15/06/2026), no doctor filter.
EXPECTED_ALL = {
    "appointments_planned": "9",
    "consultations_done": "4",
    "no_show_rate": "33.3",  # 2 / (4 + 2)
    "cancellation_rate": "25.0",  # 3 / 12
    "revenue": "900.00",  # 300 + 200 + 400 + 150 - (100 + 50)
    "collected": "625.00",  # 300 + 50 + 25 + 150 + 100
    "unpaid": "525.00",  # 125 + 300 + 100
    "average_wait": "14.3",  # (15 + 25 + 5 + 12) / 4 = 14.25
}
EXPECTED_DOCTOR_A = {
    "appointments_planned": "5",
    "consultations_done": "3",
    "no_show_rate": "33.3",  # 1 / (2 + 1)
    "cancellation_rate": "16.7",  # 1 / 6
    "revenue": "450.00",  # 300 + 200 - 50
    "collected": "475.00",  # 300 + 50 + 25 + 100
    "unpaid": "225.00",  # 125 + 100
    "average_wait": "20.0",  # (15 + 25) / 2
}
EXPECTED_DOCTOR_B = {
    "appointments_planned": "4",
    "consultations_done": "1",
    "no_show_rate": "33.3",  # 1 / (2 + 1)
    "cancellation_rate": "33.3",  # 2 / 6
    "revenue": "300.00",  # 400 - 100
    "collected": "0.00",
    "unpaid": "300.00",
    "average_wait": "8.5",  # (5 + 12) / 2
}


def _get(user: User, path: str = ACTIVITY, **params: Any) -> Any:
    api = APIClient()
    api.force_authenticate(user)
    return api.get(path, params)


def _values(body: dict[str, Any]) -> dict[str, Any]:
    return {item["key"]: item["value"] for item in body["kpis"]}


def _kpi(body: dict[str, Any], key: str) -> dict[str, Any]:
    return next(item for item in body["kpis"] if item["key"] == key)


# --- CA-09: manager indicators equal the reference values -----------------------------------


def test_ca09_ef54_manager_kpis_match_reference_dataset(reference: Reference):
    response = _get(reference.manager)

    assert response.status_code == 200
    body = response.json()
    assert body["dashboard"] == "manager"
    assert body["period"] == {
        "key": "month",
        "label": "Mois en cours",
        "start": "2026-06-01",
        "end": "2026-06-15",
    }
    assert body["doctor"] is None
    assert _values(body) == EXPECTED_ALL
    assert list(_values(body)) == list(kpis.DEFINITIONS)  # §5.9 order


def test_ca09_ef54_rates_expose_numerator_and_denominator(reference: Reference):
    body = _get(reference.manager).json()

    no_show, cancellation = _kpi(body, "no_show_rate"), _kpi(body, "cancellation_rate")
    assert (no_show["numerator"], no_show["denominator"]) == (2, 6)
    assert (cancellation["numerator"], cancellation["denominator"]) == (3, 12)
    assert _kpi(body, "revenue")["numerator"] is None


@pytest.mark.parametrize(
    ("doctor", "expected"), [("doctor_a", EXPECTED_DOCTOR_A), ("doctor_b", EXPECTED_DOCTOR_B)]
)
def test_ca09_ef54_manager_kpis_filtered_by_doctor(reference: Reference, doctor, expected):
    chosen = getattr(reference, doctor)

    body = _get(reference.manager, doctor=str(chosen.pk)).json()

    assert _values(body) == expected
    assert body["doctor"] == {
        "id": str(chosen.pk),
        "first_name": chosen.first_name,
        "last_name": chosen.last_name,
    }


def test_ca09_ef54_invoice_without_consultation_counted_only_without_doctor_filter(
    reference: Reference,
):
    """i4 (150,00 MAD, no consultation) is in the clinic total but in no doctor's total."""
    a = _values(_get(reference.manager, doctor=str(reference.doctor_a.pk)).json())
    b = _values(_get(reference.manager, doctor=str(reference.doctor_b.pk)).json())
    total = _values(_get(reference.manager).json())

    for key, free_invoice in (("revenue", 150), ("collected", 150), ("unpaid", 0)):
        assert float(total[key]) - float(a[key]) - float(b[key]) == free_invoice, key


def test_ca09_ef54_custom_day_uses_casablanca_day_bounds(reference: Reference):
    """01/06 00:30 local is 31/05 23:30 UTC: it belongs to 1 June. On 1 June, the 50,00 MAD
    credit note makes the revenue negative; the 100,00 MAD payment is collected."""
    body = _get(reference.manager, period="custom", start="2026-06-01", end="2026-06-01").json()

    values = _values(body)
    assert values["appointments_planned"] == "1"
    assert values["no_show_rate"] == "0.0"
    assert values["revenue"] == "-50.00"
    assert values["collected"] == "100.00"
    assert values["average_wait"] is None


def test_ca09_ef54_custom_day_before_the_month(reference: Reference):
    body = _get(reference.manager, period="custom", start="2026-05-31", end="2026-05-31").json()

    assert _values(body) == {
        "appointments_planned": "1",
        "consultations_done": "1",
        "no_show_rate": "0.0",
        "cancellation_rate": "0.0",
        "revenue": "250.00",
        "collected": "0.00",
        "unpaid": "525.00",  # « à la date du jour »: not bound to the period
        "average_wait": "20.0",
    }


def test_ef54_rates_and_wait_are_null_without_data(reference: Reference):
    body = _get(reference.manager, period="custom", start="2026-01-05", end="2026-01-05").json()

    values = _values(body)
    assert (values["no_show_rate"], values["cancellation_rate"]) == (None, None)
    assert values["average_wait"] is None
    assert values["appointments_planned"] == "0"
    assert _kpi(body, "no_show_rate")["denominator"] == 0


def test_ef54_monthly_trend_covers_12_months(reference: Reference):
    trend = _get(reference.manager).json()["trend"]

    assert [point["month"] for point in trend] == [
        *(f"2025-{month:02d}" for month in range(7, 13)),
        *(f"2026-{month:02d}" for month in range(1, 7)),
    ]
    by_month = {point.pop("month"): point for point in trend}
    assert by_month["2026-04"] == {
        "appointments_planned": 1,
        "consultations_done": 1,
        "revenue": "120.00",
        "collected": "120.00",
    }
    assert by_month["2026-05"] == {
        "appointments_planned": 1,
        "consultations_done": 1,
        "revenue": "250.00",
        "collected": "0.00",
    }
    # The whole month: appointment 12 (16/06) is included, appointments 4, 9, 15 are not.
    assert by_month["2026-06"] == {
        "appointments_planned": 10,
        "consultations_done": 4,
        "revenue": "900.00",
        "collected": "625.00",
    }
    assert by_month["2026-01"] == {
        "appointments_planned": 0,
        "consultations_done": 0,
        "revenue": "0.00",
        "collected": "0.00",
    }


def test_ef54_monthly_trend_filtered_by_doctor(reference: Reference):
    trend = _get(reference.manager, doctor=str(reference.doctor_b.pk)).json()["trend"]

    june = trend[-1]
    assert june == {
        "month": "2026-06",
        "appointments_planned": 5,  # 7, 8, 10, 12, 14
        "consultations_done": 1,
        "revenue": "300.00",
        "collected": "0.00",
    }


def test_ef55_every_kpi_carries_its_formula(reference: Reference):
    for user in (reference.manager, reference.secretary, reference.doctor_a):
        for item in _get(user).json()["kpis"]:
            assert item["label"] and item["formula"], item["key"]
    body = _get(reference.manager).json()
    assert _kpi(body, "no_show_rate")["formula"] == "Absents ÷ (Terminés + Absents)"
    assert _kpi(body, "revenue")["formula"] == (
        "Factures émises − avoirs émis, par date d’émission"  # noqa: RUF001 - cahier §5.9
    )


# --- Periods (EF-54) --------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("key", "start"),
    [
        (PeriodKey.TODAY, date(2026, 6, 15)),
        (PeriodKey.LAST_7_DAYS, date(2026, 6, 9)),
        (PeriodKey.LAST_30_DAYS, date(2026, 5, 17)),
        (PeriodKey.MONTH, date(2026, 6, 1)),
        (PeriodKey.YEAR, date(2026, 1, 1)),
    ],
)
def test_ef54_period_bounds(key, start):
    period = kpis.resolve_period(key, TODAY)

    assert (period.start, period.end) == (start, TODAY)


@pytest.mark.parametrize(
    ("period", "planned"),
    [("today", "3"), ("7d", "3"), ("30d", "10"), ("month", "9"), ("year", "11")],
)
def test_ef54_period_filter_applies(reference: Reference, period, planned):
    """Non-cancelled appointments of each window: today and 7 days (09/06 →) 5, 6, 10;
    30 days (17/05 →) the 9 of June + 11; year + 13."""
    body = _get(reference.manager, period=period).json()

    assert _values(body)["appointments_planned"] == planned


def test_ef54_custom_period_is_returned_as_asked(reference: Reference):
    body = _get(reference.manager, period="custom", start="2026-06-02", end="2026-06-05").json()

    assert body["period"]["key"] == "custom"
    assert (body["period"]["start"], body["period"]["end"]) == ("2026-06-02", "2026-06-05")
    assert _values(body)["appointments_planned"] == "4"  # 1, 2, 3, 7


def test_ef54_start_and_end_ignored_without_custom_period(reference: Reference):
    body = _get(reference.manager, period="today", start="2026-01-01", end="2026-01-31").json()

    assert (body["period"]["start"], body["period"]["end"]) == ("2026-06-15", "2026-06-15")


@pytest.mark.parametrize(
    ("params", "fields"),
    [
        ({"period": "custom"}, {"start", "end"}),
        ({"period": "custom", "start": "2026-06-01"}, {"end"}),
        ({"period": "custom", "start": "2026-06-10", "end": "2026-06-01"}, {"end"}),
        ({"period": "custom", "start": "0001-01-01", "end": "2026-06-01"}, {"start"}),
        ({"period": "custom", "start": "2026-06-01", "end": "9999-12-31"}, {"end"}),
    ],
)
def test_ef54_custom_period_validation_errors(reference: Reference, params, fields):
    response = _get(reference.manager, **params)

    assert response.status_code == 400
    body = response.json()
    assert body["code"] == "invalid_period"
    assert set(body["fields"]) == fields


@pytest.mark.parametrize(
    ("params", "field"),
    [
        ({"period": "week"}, "period"),
        ({"period": "custom", "start": "15/06/2026", "end": "2026-06-15"}, "start"),
        ({"doctor": "not-a-uuid"}, "doctor"),
    ],
)
def test_ef54_malformed_filters_are_rejected(reference: Reference, params, field):
    response = _get(reference.manager, **params)

    assert response.status_code == 400
    assert field in response.json()["fields"]


def test_ef54_doctor_filter_must_be_a_doctor(reference: Reference):
    for doctor_id in (reference.secretary.pk, uuid.uuid4()):
        response = _get(reference.manager, doctor=str(doctor_id))

        assert response.status_code == 400
        assert response.json()["fields"]["doctor"] == ["Ce médecin est introuvable."]


# --- One dashboard per role (EF-52, EF-53, §3.2) ----------------------------------------------


def test_ef52_secretary_dashboard_today(reference: Reference):
    body = _get(reference.secretary, period="month").json()

    assert body["dashboard"] == "secretary"
    assert (body["period"]["key"], body["period"]["start"]) == ("today", "2026-06-15")
    assert _values(body) == {
        "appointments_today": "3",  # 5, 6, 10 (15 is cancelled)
        "waiting_room": "1",  # 5
        "collected_today": "25.00",
        "unpaid": "525.00",
        "unpaid_invoices": "3",
    }
    [breakdown] = body["breakdowns"]
    assert breakdown["key"] == "appointments_by_status"
    assert {item["key"]: item["count"] for item in breakdown["items"]} == {
        "scheduled": 0,
        "confirmed": 1,
        "arrived": 1,
        "in_consultation": 1,
        "done": 0,
        "cancelled": 1,
        "no_show": 0,
    }
    assert body["trend"] == []


def test_ef53_doctor_dashboard_own_consultations_only(reference: Reference):
    body = _get(reference.doctor_a).json()

    assert body["dashboard"] == "doctor"
    assert body["period"]["key"] == "today"
    assert body["doctor"]["id"] == str(reference.doctor_a.pk)
    assert _values(body) == {"consultations_done": "1", "patients_seen": "1", "drafts_pending": "1"}


def test_ef53_doctor_dashboard_over_the_month_counts_distinct_patients(reference: Reference):
    body = _get(reference.doctor_a, period="month").json()

    # c1 (P1), c2 (P2), c6 (P1): 3 consultations, 2 patients.
    assert _values(body) == {"consultations_done": "3", "patients_seen": "2", "drafts_pending": "1"}
    assert _values(_get(reference.doctor_b, period="month").json()) == {
        "consultations_done": "1",
        "patients_seen": "1",
        "drafts_pending": "0",
    }


def test_ef53_doctor_filter_is_ignored_for_a_doctor(reference: Reference):
    body = _get(reference.doctor_a, period="month", doctor=str(reference.doctor_b.pk)).json()

    assert body["doctor"]["id"] == str(reference.doctor_a.pk)
    assert _values(body)["consultations_done"] == "3"


@pytest.mark.parametrize("who", ["secretary", "doctor_a"])
def test_ef54_doctor_filter_ignored_and_not_checked_for_other_roles(reference: Reference, who):
    """Only the manager's dashboard reads `doctor`: any id is ignored elsewhere, so other
    roles cannot use it to test which ids belong to a doctor."""
    response = _get(getattr(reference, who), doctor=str(uuid.uuid4()))

    assert response.status_code == 200


def test_ef56_admin_has_no_activity_dashboard(reference: Reference):
    response = _get(reference.admin)

    assert response.status_code == 403
    assert response.json()["code"] == "permission_denied"


def test_d69_doctor_and_responsable_has_both_dashboards(reference: Reference):
    user = reference.doctor_a
    user.roles = [Role.MEDECIN, Role.RESPONSABLE]
    user.save()

    assert _get(user).json()["dashboard"] == "doctor"  # the first role's by default
    assert _get(user, dashboard="doctor").json()["dashboard"] == "doctor"
    manager = _get(user, dashboard="manager")
    assert manager.json()["dashboard"] == "manager"
    assert manager.json()["doctor"] is None  # the whole clinic, not only their own activity
    assert _get(user, dashboard="secretary").status_code == 403
    assert _get(user, EXPORT).status_code == 200


@pytest.mark.parametrize(
    ("who", "dashboard"),
    [
        ("doctor_a", "manager"),
        ("secretary", "manager"),
        ("secretary", "doctor"),
        ("admin", "doctor"),
    ],
)
def test_d69_another_roles_dashboard_is_refused(reference: Reference, who, dashboard):
    assert _get(getattr(reference, who), dashboard=dashboard).status_code == 403


def test_ef54_manager_dashboard_needs_the_financial_right(reference: Reference, monkeypatch):
    """The Responsable's dashboard is the §5.9 one: refused if the matrix ever withdrew
    `dashboard.financial` (single source of truth for roles)."""
    from common.permissions_matrix import MATRIX, Action, Perm

    row = MATRIX["dashboard.financial"]
    monkeypatch.setitem(
        MATRIX,
        "dashboard.financial",
        Action(row.label, {**row.perms, Role.RESPONSABLE: Perm.NO}),
    )

    assert _get(reference.manager).status_code == 403


# --- CSV export (EF-54, EF-57) ----------------------------------------------------------------


def _rows(content: bytes) -> list[list[str]]:
    text = content.decode("utf-8")
    assert text.startswith("﻿")
    return list(csv.reader(io.StringIO(text[1:]), delimiter=";"))


def test_ef54_csv_export_content(reference: Reference):
    response = _get(reference.manager, EXPORT, doctor=str(reference.doctor_a.pk))

    assert response.status_code == 200
    assert response["Content-Type"] == "text/csv; charset=utf-8"
    assert response["Content-Disposition"] == (
        'attachment; filename="indicateurs-2026-06-01-2026-06-15.csv"'
    )
    assert response["Cache-Control"] == "no-store"
    header, *rows = _rows(response.content)
    assert header == ["Indicateur", "Valeur", "Unité", "Formule", "Début", "Fin", "Médecin"]
    assert [(row[0], row[1], row[2]) for row in rows] == [
        ("Rendez-vous planifiés", "5", ""),
        ("Consultations réalisées", "3", ""),
        ("Taux d’absence", "33,3", "%"),
        ("Taux d’annulation", "16,7", "%"),
        ("Chiffre d’affaires facturé", "450,00", "MAD"),
        ("Encaissements", "475,00", "MAD"),
        ("Impayés", "225,00", "MAD"),
        ("Attente moyenne", "20,0", "min"),
    ]
    assert {(row[4], row[5], row[6]) for row in rows} == {
        ("01/06/2026", "15/06/2026", "Amina Alaoui")
    }
    assert rows[2][3] == "Absents ÷ (Terminés + Absents)"


def test_ef54_csv_export_empty_value_and_all_doctors(reference: Reference):
    response = _get(
        reference.manager, EXPORT, period="custom", start="2026-01-05", end="2026-01-05"
    )

    _, *rows = _rows(response.content)
    assert rows[2][1] == ""  # no rate without appointments
    assert rows[0][6] == "Tous les médecins"


def test_ef54_csv_export_neutralizes_spreadsheet_formulas(reference: Reference):
    doctor = UserFactory.create(role=Role.MEDECIN, first_name="=HYPERLINK(1)", last_name="X")

    _, *rows = _rows(_get(reference.manager, EXPORT, doctor=str(doctor.pk)).content)

    assert rows[0][6] == "'=HYPERLINK(1) X"


def test_ef57_csv_export_is_audited_without_figures(reference: Reference):
    _get(reference.manager, EXPORT, period="7d", doctor=str(reference.doctor_b.pk))

    event = AuditEvent.objects.get(action=AuditAction.DATA_EXPORT)
    assert event.actor == reference.manager
    assert (event.resource_type, event.resource_id) == ("dashboard", "kpis")
    assert event.details == {
        "kind": "kpis",
        "period": "7d",
        "start": "2026-06-09",
        "end": "2026-06-15",
        "doctor": str(reference.doctor_b.pk),
    }


def test_ef54_csv_export_validation_error_is_json(reference: Reference):
    response = _get(reference.manager, EXPORT, period="custom")

    assert response.status_code == 400
    assert response.json()["code"] == "invalid_period"
    assert not AuditEvent.objects.filter(action=AuditAction.DATA_EXPORT).exists()


@pytest.mark.parametrize("role", [Role.MEDECIN, Role.SECRETAIRE, Role.ADMIN])
def test_ef54_csv_export_forbidden_to_other_roles(reference: Reference, role):
    response = _get(UserFactory.create(role=role), EXPORT)

    assert response.status_code == 403
    assert not AuditEvent.objects.filter(action=AuditAction.DATA_EXPORT).exists()
