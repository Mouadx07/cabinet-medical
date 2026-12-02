"""Agenda cards and bell item filled by T-26 (D-04, D-42, cahier §5.9 « Taux d’absence »)."""

from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role
from accounts.tests.factories import UserFactory
from patients.tests.factories import PatientFactory
from scheduling.models import AppointmentStatus
from scheduling.tests.factories import AppointmentFactory, at, future_day

pytestmark = pytest.mark.django_db

S = AppointmentStatus
DAY = future_day()  # the test's « today », frozen at 09:00 Africa/Casablanca


@pytest.fixture(autouse=True)
def _frozen_now(monkeypatch: pytest.MonkeyPatch) -> None:
    now = at(9, day=DAY)
    monkeypatch.setattr(timezone, "now", lambda: now)


def _card(role: str, key: str, user=None) -> dict:
    api = APIClient()
    api.force_authenticate(user or UserFactory.create(role=role))
    cards = {card["key"]: card for card in api.get("/api/home").json()["cards"]}
    return cards[key]


def _appointment(hour: int, minute: int = 0, day=DAY, **kwargs):
    start = at(hour, minute, day=day)
    return AppointmentFactory.create(start=start, end=start + timedelta(minutes=20), **kwargs)


def test_d42_appointments_today_counts_the_doctors_own_agenda_and_shows_the_next() -> None:
    doctor = UserFactory.create(role=Role.MEDECIN)
    _appointment(8, doctor=doctor, status=S.DONE)
    youssef = PatientFactory.create(first_name="Youssef", last_name="Amrani")
    _appointment(10, 20, doctor=doctor, patient=youssef)
    _appointment(11, doctor=doctor, status=S.CANCELLED)
    _appointment(12, doctor=doctor)
    _appointment(10)  # another doctor
    _appointment(10, day=DAY + timedelta(days=1), doctor=doctor)  # tomorrow

    card = _card(Role.MEDECIN, "appointments_today", doctor)

    assert card["value"] == "3"
    assert card["detail"] == "Prochain : 10:20 · Youssef Amrani"


def test_d42_appointments_today_for_the_secretary_counts_every_doctor_and_to_confirm() -> None:
    _appointment(10)
    _appointment(10)
    _appointment(11, status=S.CONFIRMED)
    _appointment(12, status=S.CANCELLED)

    card = _card(Role.SECRETAIRE, "appointments_today")

    assert (card["value"], card["detail"]) == ("3", "2 encore à confirmer")


def test_d42_appointments_today_for_the_secretary_all_confirmed() -> None:
    _appointment(10, status=S.CONFIRMED)

    card = _card(Role.SECRETAIRE, "appointments_today")

    assert (card["value"], card["detail"]) == ("1", "Tous confirmés")


def test_d42_appointments_today_without_appointment() -> None:
    card = _card(Role.SECRETAIRE, "appointments_today")

    assert (card["value"], card["detail"]) == ("0", "Aucun rendez-vous aujourd’hui")


def test_d42_appointments_today_when_all_are_past() -> None:
    doctor = UserFactory.create(role=Role.MEDECIN)
    _appointment(8, status=S.DONE, doctor=doctor)

    card = _card(Role.MEDECIN, "appointments_today", doctor)

    assert (card["value"], card["detail"]) == ("1", "Plus aucun rendez-vous à venir aujourd’hui")


def test_d42_no_show_rate_is_absents_over_done_and_absents_last_30_days() -> None:
    past = DAY - timedelta(days=3)
    for _ in range(3):
        _appointment(10, day=past, status=S.DONE)
    _appointment(11, day=past, status=S.NO_SHOW)
    _appointment(12, day=past, status=S.CANCELLED)  # not in the formula
    _appointment(10, day=DAY - timedelta(days=31), status=S.NO_SHOW)  # outside the window

    card = _card(Role.RESPONSABLE, "no_show_rate")

    assert card["value"] == "25,0\u00a0%"
    assert card["detail"] == "Sur les 30 derniers jours"


def test_d42_no_show_rate_without_data() -> None:
    card = _card(Role.RESPONSABLE, "no_show_rate")

    assert card["value"] == "—"


def test_d04_secretary_bell_counts_tomorrows_planned_appointments() -> None:
    tomorrow = DAY + timedelta(days=1)
    _appointment(10, day=tomorrow)
    _appointment(11, day=tomorrow)
    _appointment(12, day=tomorrow, status=S.CONFIRMED)
    _appointment(10, day=DAY)
    api = APIClient()
    api.force_authenticate(UserFactory.create(role=Role.SECRETAIRE))

    body = api.get("/api/notifications").json()

    assert body == {
        "items": [{"key": "appointments_to_confirm", "app": "agenda", "count": 2}],
        "total": 2,
    }
