"""Status changes (cahier §6.7, RG-12, RG-13, EF-29 → EF-32, RG-26, D-47)."""

from collections.abc import Callable
from datetime import timedelta
from typing import Any

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User
from scheduling.models import Appointment, AppointmentStatus
from scheduling.services import day_bounds
from scheduling.tests.factories import AppointmentFactory, at

pytestmark = pytest.mark.django_db

Client = Callable[[User], APIClient]
S = AppointmentStatus

# Endpoint suffix → target status.
ENDPOINTS = {
    "confirm": S.CONFIRMED,
    "cancel": S.CANCELLED,
    "arrive": S.ARRIVED,
    "call": S.IN_CONSULTATION,
    "complete": S.DONE,
    "no-show": S.NO_SHOW,
}
# Cahier §6.7, written out here (not read from the code under test), RG-12.
ALLOWED = {
    (S.SCHEDULED, S.CONFIRMED),
    (S.SCHEDULED, S.CANCELLED),
    (S.SCHEDULED, S.NO_SHOW),
    (S.SCHEDULED, S.ARRIVED),  # auto-confirmed on the way: two transitions recorded
    (S.CONFIRMED, S.ARRIVED),
    (S.CONFIRMED, S.CANCELLED),
    (S.CONFIRMED, S.NO_SHOW),
    (S.ARRIVED, S.IN_CONSULTATION),
    (S.IN_CONSULTATION, S.DONE),
}
FORBIDDEN = [
    (current, endpoint)
    for current in S.values
    for endpoint, target in ENDPOINTS.items()
    if (current, target) not in ALLOWED
]


def started(status: str = S.SCHEDULED, **kwargs: Any) -> Appointment:
    """An appointment that began an hour ago (« Absent » is then possible)."""
    start = timezone.now() - timedelta(hours=1)
    return AppointmentFactory.create(
        status=status, start=start, end=start + timedelta(minutes=20), **kwargs
    )


def post(client: APIClient, appointment: Appointment, endpoint: str, **extra: Any) -> Any:
    payload: dict[str, Any] = {"version": appointment.version, **extra}
    if endpoint == "cancel":
        payload.setdefault("reason", "Empêchement du patient")
    return client.post(f"/api/appointments/{appointment.pk}/{endpoint}", payload, format="json")


@pytest.mark.parametrize(("current", "target"), sorted(ALLOWED))
def test_rg12_each_allowed_transition(
    client_for: Client, secretary: User, current: str, target: str
) -> None:
    appointment = started(current)
    endpoint = next(name for name, status in ENDPOINTS.items() if status == target)

    response = post(client_for(secretary), appointment, endpoint)

    assert response.status_code == 200, response.content
    assert response.json()["status"] == target
    assert response.json()["version"] == 2


@pytest.mark.parametrize(("current", "endpoint"), FORBIDDEN)
def test_rg12_forbidden_transitions_return_409(
    client_for: Client, secretary: User, current: str, endpoint: str
) -> None:
    appointment = started(current)

    response = post(client_for(secretary), appointment, endpoint)

    assert response.status_code == 409, response.content
    assert response.json()["code"] == "invalid_transition"
    appointment.refresh_from_db()
    assert (appointment.status, appointment.version) == (current, 1)


def test_rg12_forbidden_transition_message_names_both_statuses(
    client_for: Client, secretary: User
) -> None:
    response = post(client_for(secretary), started(S.DONE), "confirm")

    assert response.json()["message"] == (
        "Impossible de passer un rendez-vous « Terminé » à « Confirmé »."
    )


@pytest.mark.parametrize("current", [S.SCHEDULED, S.CONFIRMED])
def test_rg12_absent_before_start_returns_409(
    client_for: Client, secretary: User, current: str
) -> None:
    appointment = AppointmentFactory.create(status=current, start=at(10), end=at(10, 20))

    response = post(client_for(secretary), appointment, "no-show")

    assert response.status_code == 409
    assert response.json()["code"] == "no_show_before_start"
    appointment.refresh_from_db()
    assert appointment.status == current


def test_rg12_planned_to_arrived_records_two_transitions(
    client_for: Client, secretary: User
) -> None:
    appointment = AppointmentFactory.create(start=at(10), end=at(10, 20))

    response = post(client_for(secretary), appointment, "arrive")

    assert response.status_code == 200
    steps = list(appointment.status_history.values_list("from_status", "to_status"))
    assert steps == [(S.SCHEDULED, S.CONFIRMED), (S.CONFIRMED, S.ARRIVED)]
    appointment.refresh_from_db()
    assert appointment.arrived_at is not None
    assert appointment.version == 2


def test_ef31_arrive_sets_arrived_at_and_call_sets_called_at(
    client_for: Client, secretary: User, doctor: User
) -> None:
    appointment = started(S.CONFIRMED, doctor=doctor)
    before = timezone.now()

    post(client_for(secretary), appointment, "arrive")
    appointment.refresh_from_db()
    post(client_for(doctor), appointment, "call")
    appointment.refresh_from_db()

    assert appointment.status == S.IN_CONSULTATION
    assert appointment.arrived_at is not None and appointment.arrived_at >= before
    assert appointment.called_at is not None and appointment.called_at >= appointment.arrived_at


def test_d08_doctor_may_arrive_and_call_another_doctors_patient(
    client_for: Client, doctor: User, other_doctor: User
) -> None:
    appointment = started(S.CONFIRMED, doctor=other_doctor)
    api = client_for(doctor)

    assert post(api, appointment, "arrive").status_code == 200
    appointment.refresh_from_db()
    assert post(api, appointment, "call").status_code == 200


def test_d47_done_only_from_in_consultation(client_for: Client, secretary: User) -> None:
    appointment = started(S.IN_CONSULTATION)

    response = post(client_for(secretary), appointment, "complete")

    assert response.json()["status"] == S.DONE


def test_ef29_cancel_requires_reason(client_for: Client, secretary: User) -> None:
    appointment = AppointmentFactory.create(start=at(10), end=at(10, 20))
    api = client_for(secretary)
    url = f"/api/appointments/{appointment.pk}/cancel"

    missing = api.post(url, {"version": 1}, format="json")
    blank = api.post(url, {"version": 1, "reason": "   "}, format="json")

    assert missing.status_code == 400
    assert "reason" in missing.json()["fields"]
    assert blank.status_code == 400
    assert "reason" in blank.json()["fields"]
    appointment.refresh_from_db()
    assert appointment.status == S.SCHEDULED


def test_ef29_cancel_records_reason_and_frees_slot(
    client_for: Client, secretary: User, book: Any
) -> None:
    first = book(at(10)).json()
    appointment = Appointment.objects.get(pk=first["id"])

    response = post(client_for(secretary), appointment, "cancel", reason="Patient en voyage")

    assert response.json()["cancel_reason"] == "Patient en voyage"
    assert book(at(10)).status_code == 201


def test_ef30_history_has_author_and_time(client_for: Client, secretary: User, book: Any) -> None:
    body = book(at(10)).json()
    appointment = Appointment.objects.get(pk=body["id"])
    post(client_for(secretary), appointment, "confirm")

    detail = client_for(secretary).get(f"/api/appointments/{appointment.pk}").json()

    assert [(h["from_status"], h["to_status"]) for h in detail["history"]] == [
        ("", S.SCHEDULED),
        (S.SCHEDULED, S.CONFIRMED),
    ]
    assert {h["changed_by"] for h in detail["history"]} == {str(secretary.pk)}
    assert {h["changed_by_name"] for h in detail["history"]} == {"Salma Idrissi"}
    assert all(h["changed_at"] for h in detail["history"])


@pytest.mark.parametrize("endpoint", list(ENDPOINTS))
def test_rg26_stale_version_on_transition_returns_409(
    client_for: Client, secretary: User, endpoint: str
) -> None:
    appointment = started(S.SCHEDULED)
    Appointment.objects.filter(pk=appointment.pk).update(version=2)

    response = post(client_for(secretary), appointment, endpoint)  # sends version 1

    assert response.status_code == 409
    assert response.json()["code"] == "stale_version"


# --- Day closing (EF-32, D-47) -------------------------------------------------------------


def test_ef32_day_closing_lists_only_confirmed_appointments_of_the_day(
    client_for: Client, secretary: User
) -> None:
    day = at(10).date()
    confirmed = AppointmentFactory.create(status=S.CONFIRMED, start=at(10), end=at(10, 20))
    AppointmentFactory.create(status=S.SCHEDULED, start=at(11), end=at(11, 20))
    AppointmentFactory.create(status=S.ARRIVED, start=at(12), end=at(12, 20))
    next_day = at(10, day=day + timedelta(days=1))
    AppointmentFactory.create(
        status=S.CONFIRMED, start=next_day, end=next_day + timedelta(minutes=20)
    )

    response = client_for(secretary).get(f"/api/appointments/day-closing?date={day}")

    assert response.status_code == 200
    assert [row["id"] for row in response.json()] == [str(confirmed.pk)]


def test_ef32_day_closing_defaults_to_today_and_filters_by_doctor(
    client_for: Client, secretary: User, doctor: User
) -> None:
    midnight, _ = day_bounds(timezone.localdate())
    window = {"start": midnight, "end": midnight + timedelta(minutes=20)}
    mine = AppointmentFactory.create(status=S.CONFIRMED, doctor=doctor, **window)
    AppointmentFactory.create(status=S.CONFIRMED, **window)

    response = client_for(secretary).get(f"/api/appointments/day-closing?doctor={doctor.pk}")

    assert [row["id"] for row in response.json()] == [str(mine.pk)]


def test_ef32_day_closing_marks_absent(client_for: Client, secretary: User) -> None:
    first, second = started(S.CONFIRMED), started(S.CONFIRMED)
    items = [{"id": str(a.pk), "version": 1} for a in (first, second)]

    response = client_for(secretary).post(
        "/api/appointments/day-closing", {"items": items}, format="json"
    )

    assert response.status_code == 200
    assert {row["status"] for row in response.json()} == {S.NO_SHOW}
    first.refresh_from_db()
    assert first.status_history.get().to_status == S.NO_SHOW


def test_ef32_day_closing_is_all_or_nothing(client_for: Client, secretary: User) -> None:
    late = started(S.CONFIRMED)
    upcoming = AppointmentFactory.create(status=S.CONFIRMED, start=at(10), end=at(10, 20))
    items = [{"id": str(a.pk), "version": 1} for a in (late, upcoming)]

    response = client_for(secretary).post(
        "/api/appointments/day-closing", {"items": items}, format="json"
    )

    assert response.status_code == 409
    assert response.json()["code"] == "no_show_before_start"
    late.refresh_from_db()
    assert late.status == S.CONFIRMED


def test_ef32_day_closing_requires_items(client_for: Client, secretary: User) -> None:
    response = client_for(secretary).post(
        "/api/appointments/day-closing", {"items": []}, format="json"
    )

    assert response.status_code == 400


def test_ef32_day_closing_last_representable_day_returns_200(
    client_for: Client, secretary: User
) -> None:
    """T-50 A-02: 31/12/9999 overflowed `day_bounds` into an unhandled 500."""
    response = client_for(secretary).get("/api/appointments/day-closing?date=9999-12-31")

    assert response.status_code == 200
