"""T-62: no-show forecast API (EF-74, D-48, D-65). Permissions per role are in the generated
matrix tests (common/tests/matrix_registry.py)."""

import hashlib
import json
from collections.abc import Callable
from datetime import date, timedelta
from typing import Any

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from patients.models import Patient
from patients.tests.factories import PatientFactory
from predictions import services
from scheduling.models import Appointment, AppointmentStatus
from scheduling.tests.factories import AppointmentFactory, at, open_clinic
from settings_app.models import AppointmentType

pytestmark = pytest.mark.django_db

S = AppointmentStatus
URL = "/api/predictions/noshow"
SUMMARY_URL = "/api/predictions/noshow/summary"
UNAVAILABLE = {"available": False, "message": "Prévision indisponible : aucun modèle entraîné."}
Client = Callable[[User], APIClient]


@pytest.fixture(autouse=True)
def _clinic() -> None:
    open_clinic()


@pytest.fixture
def secretary() -> User:
    return UserFactory.create(role=Role.SECRETAIRE)


@pytest.fixture
def doctor() -> User:
    return UserFactory.create(role=Role.MEDECIN)


@pytest.fixture
def manager() -> User:
    return UserFactory.create(role=Role.RESPONSABLE)


def _type(label: str = "Consultation") -> AppointmentType:
    return AppointmentType.objects.get(label=label)


def _today(offset: int = 0) -> date:
    return timezone.localdate() + timedelta(days=offset)


def _appointment(
    doctor: User,
    day: date,
    hour: int = 10,
    status: str = S.SCHEDULED,
    patient: Patient | None = None,
    lead_days: float | None = None,
    type_label: str = "Consultation",
) -> Appointment:
    appointment = AppointmentFactory.create(
        doctor=doctor,
        patient=patient or PatientFactory.create(),
        type=_type(type_label),
        start=at(hour, day=day),
        status=status,
    )
    if lead_days is not None:
        Appointment.objects.filter(pk=appointment.pk).update(
            created_at=appointment.start - timedelta(days=lead_days)
        )
    return appointment


def _window(first: int = 0, last: int = 14) -> str:
    return f"start={_today(first).isoformat()}&end={_today(last).isoformat()}"


def _get(client: APIClient, url: str) -> Any:
    response = client.get(url)
    assert response.status_code == 200, response.content
    return response.json()


def _risky_patient() -> Patient:
    """Young adult, no reminder consent, often absent: the documented risk factors."""
    patient = PatientFactory.create(
        birth_date=_today() - timedelta(days=24 * 365), reminder_consent=False
    )
    other = UserFactory.create(role=Role.MEDECIN)
    for weeks, status in ((6, S.NO_SHOW), (5, S.NO_SHOW), (4, S.DONE), (3, S.NO_SHOW)):
        _appointment(other, _today(-7 * weeks), status=status, patient=patient)
    return patient


def _regular_patient() -> Patient:
    """Older adult, reminder consent, regular visits: none of the documented risk factors.
    Fixed on purpose: a factory patient has a random age and consent, so its risk varied from
    run to run and could exceed the risky patient's (order-dependent failure, 21 Dec 2026)."""
    patient = PatientFactory.create(
        birth_date=_today() - timedelta(days=50 * 365), reminder_consent=True
    )
    other = UserFactory.create(role=Role.MEDECIN)
    for weeks in (6, 4, 2):
        _appointment(other, _today(-7 * weeks), status=S.DONE, patient=patient)
    return patient


def test_ef74_noshow_probability_level_and_three_factors(
    published: dict[str, Any], client_for: Client, secretary: User, doctor: User
) -> None:
    next_monday = _today(7 - _today().weekday())
    risky = _appointment(
        doctor,
        next_monday,
        hour=17,
        patient=_risky_patient(),
        lead_days=28,
        type_label="Première visite",
    )
    usual = _appointment(doctor, _today(2), hour=10, patient=_regular_patient(), lead_days=1)

    body = _get(client_for(secretary), f"{URL}?{_window(0, 14)}")

    assert body["available"] is True
    assert body["model"]["version"] == published["version"]
    assert body["model"]["auc"] == published["auc"]
    results = {r["appointment"]: r for r in body["results"]}
    assert set(results) == {str(risky.pk), str(usual.pk)}
    for result in results.values():
        assert 0 <= result["probability"] <= 1
        assert result["level"] in ("faible", "moyen", "élevé")
        assert result["level"] == services.level(result["probability"])
        assert len(result["factors"]) <= 3
        features = [factor["feature"] for factor in result["factors"]]
        assert set(features) <= set(services.FEATURES)
        assert len(set(features)) == len(features)
        assert all(factor["label"] for factor in result["factors"])  # wording: test below
    high = results[str(risky.pk)]
    assert len(high["factors"]) == 3
    assert high["probability"] > results[str(usual.pk)]["probability"]


def test_ef74_factor_labels_are_french_and_never_clinical() -> None:
    feats = {
        "lead_days": 21.4,
        "hour": 16.5,
        "weekday": 0,
        "appointment_type": "Première visite",
        "first_visit": True,
        "past_appointments": 4,
        "past_no_show_rate": 0.5,
        "_past_absences": 2,
        "days_since_last_visit": services.NO_VISIT_DAYS,
        "age_band": "18-29",
        "reminder_consent": False,
    }

    labels = {name: services.LABELS[name](feats) for name in services.FEATURES}

    assert labels == {
        "lead_days": "Rendez-vous pris 21 jours à l’avance",
        "hour": "Heure du rendez-vous : 16 h 30",
        "weekday": "Jour du rendez-vous : lundi",
        "appointment_type": "Type de rendez-vous : Première visite",
        "first_visit": "Première visite au cabinet",
        "past_appointments": "Rendez-vous passés : 4",
        "past_no_show_rate": "Absences passées : 2 sur 4 rendez-vous",
        "days_since_last_visit": "Aucune visite récente",
        "age_band": "Tranche d’âge : 18 à 29 ans",
        "reminder_consent": "Pas de consentement aux rappels",
    }
    short = {**feats, "lead_days": 0.4, "days_since_last_visit": 1.2, "hour": 9.0}
    assert services.LABELS["lead_days"](short) == "Rendez-vous pris moins d’un jour à l’avance"
    assert services.LABELS["days_since_last_visit"](short) == "Dernière visite il y a 1 jour"
    assert services.LABELS["hour"](short) == "Heure du rendez-vous : 9 h"


def test_ef74_noshow_level_matches_thresholds(
    published: dict[str, Any], client_for: Client, doctor: User, settings: Any
) -> None:
    _appointment(doctor, _today(3))
    _appointment(doctor, _today(4), status=S.CONFIRMED)

    settings.NOSHOW_THRESHOLD_MEDIUM, settings.NOSHOW_THRESHOLD_HIGH = 0.0, 0.0
    assert {r["level"] for r in _get(client_for(doctor), f"{URL}?{_window()}")["results"]} == {
        "élevé"
    }
    settings.NOSHOW_THRESHOLD_MEDIUM, settings.NOSHOW_THRESHOLD_HIGH = 0.0, 1.01
    assert {r["level"] for r in _get(client_for(doctor), f"{URL}?{_window()}")["results"]} == {
        "moyen"
    }
    settings.NOSHOW_THRESHOLD_MEDIUM, settings.NOSHOW_THRESHOLD_HIGH = 1.01, 1.01
    assert {r["level"] for r in _get(client_for(doctor), f"{URL}?{_window()}")["results"]} == {
        "faible"
    }


@pytest.mark.parametrize(
    ("probability", "expected"),
    [
        (0.0, "faible"),
        (0.0999, "faible"),
        (0.10, "moyen"),
        (0.2499, "moyen"),
        (0.25, "élevé"),
        (1.0, "élevé"),
    ],
)
def test_ef74_level_boundaries(probability: float, expected: str) -> None:
    assert services.level(probability) == expected


def test_ef74_noshow_only_scheduled_or_confirmed_from_today(
    published: dict[str, Any], client_for: Client, secretary: User, doctor: User
) -> None:
    kept = {
        _appointment(doctor, _today(1), status=S.SCHEDULED).pk,
        _appointment(doctor, _today(2), status=S.CONFIRMED).pk,
    }
    _appointment(doctor, _today(1), hour=14, status=S.CANCELLED)
    _appointment(doctor, _today(-1), status=S.SCHEDULED)  # before today: not forecast
    _appointment(doctor, _today(-2), status=S.DONE)
    _appointment(doctor, _today(-3), status=S.NO_SHOW)

    body = _get(client_for(secretary), f"{URL}?{_window(-5, 10)}")

    assert {r["appointment"] for r in body["results"]} == {str(pk) for pk in kept}
    assert Appointment.objects.filter(status=S.CANCELLED).count() == 1  # nothing changed


def test_ef74_noshow_doctor_filter_returns_only_that_doctors_appointments(
    published: dict[str, Any], client_for: Client, secretary: User, doctor: User
) -> None:
    mine = _appointment(doctor, _today(1))
    _appointment(UserFactory.create(role=Role.MEDECIN), _today(1), hour=11)

    body = _get(client_for(secretary), f"{URL}?{_window()}&doctor={doctor.pk}")

    assert [r["appointment"] for r in body["results"]] == [str(mine.pk)]


def test_ef74_d48_noshow_window_over_42_days_returns_400(
    published: dict[str, Any], client_for: Client, doctor: User
) -> None:
    response = client_for(doctor).get(f"{URL}?{_window(0, 42)}")

    assert response.status_code == 400
    assert response.json()["code"] == "calendar_range_too_large"
    assert client_for(doctor).get(f"{URL}?{_window(0, 41)}").status_code == 200
    reversed_range = client_for(doctor).get(f"{URL}?{_window(5, 1)}")
    assert reversed_range.status_code == 400
    assert reversed_range.json()["code"] == "invalid_range"
    missing = client_for(doctor).get(URL)
    assert missing.status_code == 400 and set(missing.json()["fields"]) == {"start", "end"}


def test_ef74_noshow_over_2000_rows_returns_400_calendar_too_many_rows(
    published: dict[str, Any],
    client_for: Client,
    doctor: User,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(services, "MAX_ROWS", 2)
    for hour in (9, 10, 11):
        _appointment(doctor, _today(1), hour=hour)

    response = client_for(doctor).get(f"{URL}?{_window()}")

    assert response.status_code == 400
    assert response.json()["code"] == "calendar_too_many_rows"
    assert services.scheduling.CALENDAR_MAX_ROWS == 2000


def test_ef74_no_model_returns_prevision_indisponible(
    client_for: Client, secretary: User, manager: User
) -> None:
    assert _get(client_for(secretary), f"{URL}?{_window()}") == UNAVAILABLE
    assert _get(client_for(manager), SUMMARY_URL) == UNAVAILABLE


def test_ef74_tampered_artifact_returns_prevision_indisponible(
    published: dict[str, Any], client_for: Client, secretary: User
) -> None:
    model_file = services.model_dir() / published["model_file"]
    model_file.write_bytes(model_file.read_bytes() + b"tampered")

    assert _get(client_for(secretary), f"{URL}?{_window()}") == UNAVAILABLE


@pytest.mark.parametrize("damage", ["model_missing", "metadata_not_json", "model_not_loadable"])
def test_ef74_missing_or_unreadable_artifact_returns_prevision_indisponible(
    damage: str, published: dict[str, Any], client_for: Client, secretary: User
) -> None:
    directory = services.model_dir()
    model_file = directory / published["model_file"]
    if damage == "model_missing":
        model_file.unlink()
    elif damage == "metadata_not_json":
        (directory / services.METADATA_FILE).write_text("{not json", encoding="utf-8")
    else:  # bytes that are not a model, with a matching SHA-256
        garbage = b"not a joblib file"
        model_file.write_bytes(garbage)
        metadata = {**published, "sha256": hashlib.sha256(garbage).hexdigest()}
        (directory / services.METADATA_FILE).write_text(json.dumps(metadata), encoding="utf-8")

    assert _get(client_for(secretary), f"{URL}?{_window()}") == UNAVAILABLE


def test_ef74_summary_expected_absences_per_day_and_test_weeks(
    published: dict[str, Any], client_for: Client, manager: User, doctor: User
) -> None:
    _appointment(doctor, _today(1), hour=9)
    _appointment(doctor, _today(1), hour=10, status=S.CONFIRMED)
    _appointment(doctor, _today(3))
    _appointment(doctor, _today(9))  # after the period
    forecast = services.forecast(_today(0), _today(6))

    body = _get(client_for(manager), f"{SUMMARY_URL}?period=7")

    assert body["available"] is True
    assert body["model"]["baseline_auc"] == published["baseline_auc"]
    assert [d["date"] for d in body["days"]] == [_today(i).isoformat() for i in range(7)]
    assert [d["appointments"] for d in body["days"]] == [0, 2, 0, 1, 0, 0, 0]
    expected = sum(r["probability"] for r in forecast["results"])
    assert sum(d["expected_absences"] for d in body["days"]) == pytest.approx(expected, abs=0.02)
    assert body["test_weeks"] == published["test_weeks"]["all"]
    assert sum(w["actual"] for w in body["test_weeks"]) == published["absences"]["test"]


def test_ef74_summary_doctor_filter_and_default_period(
    published: dict[str, Any], client_for: Client, manager: User, doctor: User
) -> None:
    _appointment(doctor, _today(1))
    _appointment(UserFactory.create(role=Role.MEDECIN), _today(1), hour=11)

    body = _get(client_for(manager), f"{SUMMARY_URL}?doctor={doctor.pk}")

    assert len(body["days"]) == 7
    assert sum(d["appointments"] for d in body["days"]) == 1
    assert body["test_weeks"] == []  # this doctor has no appointment in the test window


@pytest.mark.parametrize("period", ["0", "43", "x"])
def test_ef74_summary_period_over_42_days_returns_400(
    period: str, published: dict[str, Any], client_for: Client, manager: User
) -> None:
    response = client_for(manager).get(f"{SUMMARY_URL}?period={period}")

    assert response.status_code == 400
    body = response.json()
    assert body["code"] and body["message"] and "period" in body["fields"]
