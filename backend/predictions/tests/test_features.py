"""T-62: features of the no-show forecast (EF-74, D-65 (2)(3), D-11) and the temporal split."""

from datetime import date, datetime, time, timedelta
from typing import Any

import pytest
from django.apps import apps
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from common.clinical import CLINICAL_FIELDS
from patients.tests.factories import PatientFactory
from predictions import services
from predictions.services import AppointmentRow, History
from predictions.tests.conftest import TODAY
from predictions.tests.rows import end_of, seed_rows
from scheduling.models import AppointmentStatus
from scheduling.tests.factories import AppointmentFactory, at

S = AppointmentStatus
EXCLUDED_PATIENT_FIELDS = {"sex", "coverage_organism", "registration_number", "is_ald"}


def _row(start: datetime, status: str = S.CONFIRMED, **overrides: Any) -> AppointmentRow:
    values: dict[str, Any] = {
        "id": f"a-{start.isoformat()}",
        "doctor_id": "d-1",
        "patient_id": "p-1",
        "start": start,
        "end": start + timedelta(minutes=20),
        "created_at": start - timedelta(days=3),
        "status": status,
        "type_label": "Consultation",
        "birth_date": date(1990, 5, 1),
        "reminder_consent": True,
    }
    values.update(overrides)
    return AppointmentRow(**values)


def _moment(day: date, hour: int = 10) -> datetime:
    return timezone.make_aware(datetime.combine(day, time(hour)))


@pytest.mark.django_db
def test_ef74_features_exclude_sex_coverage_and_clinical_data() -> None:
    # The allow-list: scheduling data only (D-65 (2)), no sex, coverage nor clinical field.
    assert set(services.FEATURES) == set(services.FEATURE_SOURCES)
    clinical_names = {name for names in CLINICAL_FIELDS.values() for name in names}
    assert not set(services.FEATURES) & (EXCLUDED_PATIENT_FIELDS | clinical_names)
    for sources in services.FEATURE_SOURCES.values():
        for model_label, field_name in sources:
            assert model_label not in CLINICAL_FIELDS
            assert field_name not in CLINICAL_FIELDS.get(model_label, ())
            if model_label == "patients.patient":
                assert field_name not in EXCLUDED_PATIENT_FIELDS
    assert not set(services.ROW_FIELDS) & EXCLUDED_PATIENT_FIELDS

    # Building the features (training rows, scoring with histories) queries no clinical table.
    patient = PatientFactory.create()
    AppointmentFactory.create(patient=patient, start=at(10), status=S.SCHEDULED)
    AppointmentFactory.create(
        patient=patient, start=at(10, day=timezone.localdate() - timedelta(days=9)), status=S.DONE
    )
    clinical_tables = {apps.get_model(label)._meta.db_table for label in CLINICAL_FIELDS}
    with CaptureQueriesContext(connection) as queries:
        rows = services.training_rows() + services.load_rows(
            services.upcoming(timezone.localdate(), timezone.localdate() + timedelta(days=10))
        )
        history = services.load_histories(r.patient_id for r in rows)
        built = [
            services.features(r, history.get(r.patient_id), timezone.now(), 0.05) for r in rows
        ]
    assert built
    sql = " ".join(query["sql"] for query in queries.captured_queries).lower()
    for table in clinical_tables:
        assert f'"{table}"' not in sql, table
    assert '"sex"' not in sql and '"coverage_organism"' not in sql


def test_ef74_temporal_split_has_no_leakage() -> None:
    rows = seed_rows(TODAY)
    parts = services.split_rows(rows, end_of(TODAY))

    assert all(len(part) > services.MIN_ROWS_PER_SPLIT for part in parts.values())
    test_start = min(r.start for r in parts["test"])
    assert all(r.start < test_start for r in parts["train"] + parts["validation"])
    assert all(r.start < min(v.start for v in parts["validation"]) for r in parts["train"])
    # Test = the last 4 weeks (local days), validation = the 4 before.
    last = max(timezone.localtime(r.start).date() for r in parts["test"])
    first_test = min(timezone.localtime(r.start).date() for r in parts["test"])
    assert (last - first_test).days < services.TEST_DAYS
    assert all(r.status in services.FINISHED for part in parts.values() for r in part)
    # Annulé and not-yet-finished appointments are never labelled.
    labelled = {r.id for part in parts.values() for r in part}
    assert not any(r.status not in services.FINISHED for r in rows if r.id in labelled)


def test_ef74_history_features_ignore_appointments_at_or_after_reference() -> None:
    day = date(2026, 11, 2)
    reference = _moment(day)
    history = History(
        starts=[
            _moment(day - timedelta(days=20)),
            _moment(day - timedelta(days=10)),
            reference,
            _moment(day + timedelta(days=5)),
        ],
        absent=[True, False, True, True],
    )

    feats = services.features(_row(reference), history, reference, clinic_rate=0.04)

    assert feats["past_appointments"] == 2  # the one at the reference time and after: ignored
    assert feats["_past_absences"] == 1
    assert feats["first_visit"] is False
    assert feats["days_since_last_visit"] == pytest.approx(10)
    expected = (1 + services.PRIOR_WEIGHT * 0.04) / (2 + services.PRIOR_WEIGHT)
    assert feats["past_no_show_rate"] == pytest.approx(expected)


def test_ef74_scoring_measures_the_visit_gap_from_the_appointment_start() -> None:
    """Scoring an appointment weeks ahead: history is what is known now, but the gap since
    the last visit is measured to the appointment's start, as in training."""
    now = _moment(date(2026, 11, 2))
    start = now + timedelta(days=21)
    history = History(
        starts=[now - timedelta(days=10), now + timedelta(days=7)],
        absent=[False, False],
    )

    feats = services.features(_row(start), history, now, clinic_rate=0.04)

    assert feats["past_appointments"] == 1  # the one after `now` is not known yet
    assert feats["days_since_last_visit"] == pytest.approx(31)


def test_ef74_features_without_history_use_the_clinic_rate() -> None:
    reference = _moment(date(2026, 11, 2), 16)
    row = _row(reference, created_at=reference - timedelta(days=21), reminder_consent=False)

    feats = services.features(row, None, reference, clinic_rate=0.05)

    assert feats["first_visit"] is True
    assert feats["past_appointments"] == 0
    assert feats["past_no_show_rate"] == pytest.approx(0.05)
    assert feats["days_since_last_visit"] == services.NO_VISIT_DAYS
    assert feats["lead_days"] == pytest.approx(21)
    assert feats["hour"] == 16
    assert feats["weekday"] == 0  # a Monday
    assert feats["age_band"] == "30-44"
    assert feats["reminder_consent"] is False


@pytest.mark.parametrize(
    ("birth", "band"),
    [
        (date(2010, 1, 1), "0-17"),
        (date(2000, 1, 1), "18-29"),
        (date(1970, 1, 1), "45-64"),
        (date(1940, 1, 1), "65+"),
    ],
)
def test_ef74_age_band_on_the_day(birth: date, band: str) -> None:
    assert services.age_band(birth, date(2026, 12, 7)) == band
