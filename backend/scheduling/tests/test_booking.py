"""Booking and moving appointments.

EF-26 → EF-28, RG-08 → RG-11, RG-13, RG-26, D-08, D-49, D-57.
"""

from collections.abc import Callable
from datetime import date, time, timedelta
from typing import Any

import pytest
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from patients.models import Patient, PatientStatus
from patients.tests.factories import PatientFactory
from scheduling.models import Appointment, AppointmentStatus
from scheduling.services import BOOKING_HORIZON_DAYS, SUGGESTION_HORIZON_DAYS
from scheduling.tests.factories import AppointmentFactory, at, future_day, open_clinic
from settings_app.availability import unavailability_reason
from settings_app.models import ClosureKind, OpeningHours
from settings_app.tests.factories import AppointmentTypeFactory, ClosureFactory

pytestmark = pytest.mark.django_db

Client = Callable[[User], APIClient]
S = AppointmentStatus


def starts(body: dict[str, Any]) -> list[str]:
    """The suggested starts, as local HH:MM."""
    return [f"{timezone.localtime(parse_datetime(s['start'])):%H:%M}" for s in body["suggestions"]]


def busy(doctor: User, hour: int, minute: int = 0, minutes: int = 20, **kwargs: Any) -> Any:
    start = at(hour, minute)
    return AppointmentFactory.create(
        doctor=doctor, start=start, end=start + timedelta(minutes=minutes), **kwargs
    )


# --- Create (EF-26) ------------------------------------------------------------------------


def test_ef26_secretary_books_planned_appointment(book, doctor: User, patient: Patient) -> None:
    response = book(at(10), reason="Contrôle tension")

    assert response.status_code == 201, response.content
    body = response.json()
    assert body["status"] == S.SCHEDULED
    assert body["doctor"] == str(doctor.pk)
    assert body["patient"]["id"] == str(patient.pk)
    assert body["reason"] == "Contrôle tension"
    assert body["version"] == 1
    appointment = Appointment.objects.get(pk=body["id"])
    assert appointment.status_history.count() == 1
    assert appointment.status_history.get().to_status == S.SCHEDULED


def test_ef26_duration_defaults_to_type_default_duration(book) -> None:
    body = book(at(10)).json()

    assert body["duration"] == 20
    assert parse_datetime(body["end"]) == at(10, 20)


def test_ef26_explicit_duration_overrides_the_type(book) -> None:
    body = book(at(10), duration=45).json()

    assert body["duration"] == 45


@pytest.mark.parametrize("status", [PatientStatus.ARCHIVED, PatientStatus.MERGED])
def test_ef26_rejects_archived_or_merged_patient(book, status: str) -> None:
    kept = PatientFactory.create()
    patient = PatientFactory.create(
        status=status, merged_into=kept if status == PatientStatus.MERGED else None
    )

    response = book(at(10), patient=patient)

    assert response.status_code == 400
    assert response.json()["code"] == "patient_not_active"
    assert "patient" in response.json()["fields"]


def test_ef26_rejects_inactive_doctor(book) -> None:
    response = book(at(10), doctor=UserFactory.create(role=Role.MEDECIN, is_active=False))

    assert response.status_code == 400
    assert response.json()["code"] == "invalid_doctor"


def test_ef26_rejects_non_medecin_as_doctor(book, secretary: User) -> None:
    response = book(at(10), doctor=secretary)

    assert response.status_code == 400
    assert "doctor" in response.json()["fields"]


def test_ef26_rejects_inactive_type(book) -> None:
    response = book(at(10), type=AppointmentTypeFactory.create(is_active=False))

    assert response.status_code == 400
    assert response.json()["code"] == "appointment_type_inactive"


# --- Overlaps (RG-08, RG-11, EF-27) --------------------------------------------------------


def test_rg08_rejects_overlapping_appointment_same_doctor(book, doctor: User) -> None:
    busy(doctor, 10)

    response = book(at(10, 10))

    assert response.status_code == 409
    body = response.json()
    assert body["code"] == "slot_conflict"
    assert body["message"] == "Ce créneau chevauche un autre rendez-vous du médecin."
    assert len(body["suggestions"]) == 3


def test_rg08_adjacent_slots_allowed(book, doctor: User) -> None:
    busy(doctor, 10)

    assert book(at(10, 20)).status_code == 201
    assert book(at(9, 40), patient=PatientFactory.create()).status_code == 201


def test_rg08_cancelled_appointment_frees_slot(book, doctor: User) -> None:
    busy(doctor, 10, status=S.CANCELLED)

    assert book(at(10)).status_code == 201


def test_rg08_no_show_keeps_the_slot(book, doctor: User) -> None:
    busy(doctor, 10, status=S.NO_SHOW)

    assert book(at(10)).status_code == 409


def test_rg11_rejects_patient_overlap_across_doctors(
    book, patient: Patient, other_doctor: User
) -> None:
    busy(other_doctor, 10, patient=patient)

    response = book(at(10, 15))

    assert response.status_code == 409
    assert response.json()["message"] == "Le patient a déjà un rendez-vous sur ce créneau."


def test_ef27_conflict_returns_three_next_slots(book, doctor: User) -> None:
    busy(doctor, 10)

    response = book(at(10))

    assert starts(response.json()) == ["10:20", "10:40", "11:00"]


def test_ef27_suggestions_respect_rg09_rg10_and_both_overlaps(
    book, doctor: User, other_doctor: User, patient: Patient
) -> None:
    open_clinic(break_start=time(12))  # break 12:00-13:00
    busy(doctor, 11)
    busy(other_doctor, 11, 20, patient=patient)

    body = book(at(11)).json()

    assert starts(body) == ["11:40", "13:00", "13:20"]
    for slot in body["suggestions"]:
        start, end = parse_datetime(slot["start"]), parse_datetime(slot["end"])
        assert start is not None and end is not None
        assert start > timezone.now()
        assert unavailability_reason(doctor.id, start, end) is None


def test_ef27_suggestions_stop_at_30_day_horizon(book, doctor: User) -> None:
    day = future_day()
    OpeningHours.objects.exclude(weekday=day.weekday()).update(is_open=False, start=None, end=None)
    OpeningHours.objects.filter(weekday=day.weekday()).update(start=time(10), end=time(10, 20))
    busy(doctor, 10)
    ClosureFactory.create(
        kind=ClosureKind.CLOSURE,
        start_date=day + timedelta(days=1),
        end_date=day + timedelta(days=27),
    )

    body = book(at(10)).json()

    # Only day + 28 is open and within 30 days; day + 35 is beyond the horizon (D-49).
    assert SUGGESTION_HORIZON_DAYS == 30
    assert [parse_datetime(s["start"]) for s in body["suggestions"]] == [
        at(10, day=day + timedelta(days=28))
    ]


# --- Opening hours and grid (RG-09, RG-10) -------------------------------------------------


@pytest.mark.parametrize(
    ("setup", "hour", "minute", "code"),
    [
        (None, 19, 50, "outside_opening_hours"),
        (None, 7, 50, "outside_opening_hours"),
        ("break", 13, 0, "during_break"),
        ("closure", 10, 0, "clinic_closed"),
        ("holiday", 10, 0, "clinic_closed"),
        ("leave", 10, 0, "doctor_on_leave"),
    ],
)
def test_rg09_refuses_slot_outside_availability(
    book, doctor: User, setup: str | None, hour: int, minute: int, code: str
) -> None:
    day = future_day()
    if setup == "break":
        open_clinic(break_start=time(13))
    elif setup in ("closure", "holiday"):
        kind = ClosureKind.CLOSURE if setup == "closure" else ClosureKind.HOLIDAY
        ClosureFactory.create(kind=kind, start_date=day, end_date=day)
    elif setup == "leave":
        ClosureFactory.create(kind=ClosureKind.LEAVE, start_date=day, end_date=day, doctor=doctor)

    response = book(at(hour, minute))

    assert response.status_code == 409
    assert response.json()["code"] == code
    assert "suggestions" in response.json()


def test_rg09_other_doctor_leave_does_not_block(book, other_doctor: User) -> None:
    day = future_day()
    ClosureFactory.create(kind=ClosureKind.LEAVE, start_date=day, end_date=day, doctor=other_doctor)

    assert book(at(10)).status_code == 201


def test_rg10_rejects_past(book) -> None:
    response = book(timezone.now() - timedelta(days=1))

    assert response.status_code == 409
    assert response.json()["code"] == "slot_in_past"


def test_d57_rejects_appointment_more_than_one_year_ahead(book) -> None:
    """T-50 A-03 (D-57): 31/12/9999 used to be accepted; the last bookable day is today + 365."""
    for day in (
        timezone.localdate() + timedelta(days=BOOKING_HORIZON_DAYS + 1),
        date(9999, 12, 31),
    ):
        response = book(at(10, day=day))

        assert response.status_code == 400
        assert response.json()["code"] == "slot_too_far"
        assert response.json()["fields"] == {
            "start": ["Impossible de placer un rendez-vous plus d’un an à l’avance."]
        }
    assert not Appointment.objects.exists()


def test_d57_accepts_appointment_365_days_ahead(book) -> None:
    day = timezone.localdate() + timedelta(days=BOOKING_HORIZON_DAYS)

    assert book(at(10, day=day)).status_code == 201


def test_rg10_rejects_off_grid_start(book) -> None:
    response = book(at(10, 3))

    assert response.status_code == 409
    assert response.json()["code"] == "slot_off_grid"
    assert starts(response.json())[0] == "10:05"


@pytest.mark.parametrize("duration", [4, 121, 22, 0])
def test_rg10_rejects_duration_outside_5_120_or_off_grid(book, duration: int) -> None:
    response = book(at(10), duration=duration)

    assert response.status_code == 400
    assert "duration" in response.json()["fields"]


@pytest.mark.parametrize("duration", [5, 120])
def test_rg10_accepts_duration_bounds(book, duration: int) -> None:
    assert book(at(10), duration=duration).status_code == 201


# --- Own agenda (D-08) ---------------------------------------------------------------------


def test_d08_doctor_books_on_own_agenda(book, doctor: User) -> None:
    assert book(at(10), as_user=doctor).status_code == 201


def test_d08_doctor_cannot_book_on_another_agenda(book, doctor: User, other_doctor: User) -> None:
    response = book(at(10), as_user=doctor, doctor=other_doctor)

    assert response.status_code == 403


def test_d08_doctor_cannot_move_own_appointment_to_another_doctor(
    client_for: Client, doctor: User, other_doctor: User
) -> None:
    appointment = busy(doctor, 10)

    response = client_for(doctor).patch(
        f"/api/appointments/{appointment.pk}",
        {"doctor": str(other_doctor.pk), "version": 1},
        format="json",
    )

    assert response.status_code == 403


@pytest.mark.parametrize(
    ("method", "suffix", "payload"),
    [
        ("patch", "", {"reason": "Suivi", "version": 1}),
        ("post", "/confirm", {"version": 1}),
        ("post", "/cancel", {"reason": "Empêchement", "version": 1}),
    ],
)
def test_d08_doctor_cannot_manage_another_doctors_appointment(
    client_for: Client, doctor: User, other_doctor: User, method: str, suffix: str, payload: Any
) -> None:
    appointment = busy(other_doctor, 10)

    response = getattr(client_for(doctor), method)(
        f"/api/appointments/{appointment.pk}{suffix}", payload, format="json"
    )

    assert response.status_code == 403
    appointment.refresh_from_db()
    assert appointment.version == 1


# --- Move and edit (EF-28, RG-13, RG-26) ---------------------------------------------------


def _patch(client: APIClient, appointment: Appointment, **fields: Any) -> Any:
    payload = {"version": appointment.version, **fields}
    for key, value in list(payload.items()):
        if hasattr(value, "isoformat"):
            payload[key] = value.isoformat()
    return client.patch(f"/api/appointments/{appointment.pk}", payload, format="json")


def test_ef28_move_to_free_slot(client_for: Client, secretary: User, doctor: User) -> None:
    appointment = busy(doctor, 10)

    response = _patch(client_for(secretary), appointment, start=at(15))

    assert response.status_code == 200, response.content
    assert parse_datetime(response.json()["start"]) == at(15)
    assert parse_datetime(response.json()["end"]) == at(15, 20)
    assert response.json()["version"] == 2


def test_ef28_resize_over_its_own_slot_is_allowed(
    client_for: Client, secretary: User, doctor: User
) -> None:
    appointment = busy(doctor, 10)

    response = _patch(client_for(secretary), appointment, duration=40)

    assert response.status_code == 200, response.content
    assert response.json()["duration"] == 40


def test_ef28_move_and_resize_apply_same_checks(
    client_for: Client, secretary: User, doctor: User
) -> None:
    appointment = busy(doctor, 10)
    busy(doctor, 11)
    api = client_for(secretary)

    assert _patch(api, appointment, start=at(11, 10)).json()["code"] == "slot_conflict"
    assert _patch(api, appointment, duration=80).json()["code"] == "slot_conflict"
    assert _patch(api, appointment, start=at(19, 50)).json()["code"] == "outside_opening_hours"
    past = timezone.now() - timedelta(days=1)
    assert _patch(api, appointment, start=past).json()["code"] == "slot_in_past"
    assert _patch(api, appointment, duration=125).status_code == 400
    appointment.refresh_from_db()
    assert (appointment.start, appointment.version) == (at(10), 1)


def test_d57_move_beyond_one_year_is_refused(
    client_for: Client, secretary: User, doctor: User
) -> None:
    appointment = busy(doctor, 10)
    far = at(10, day=timezone.localdate() + timedelta(days=BOOKING_HORIZON_DAYS + 1))

    response = _patch(client_for(secretary), appointment, start=far)

    assert response.status_code == 400
    assert response.json()["code"] == "slot_too_far"
    appointment.refresh_from_db()
    assert appointment.start == at(10)


def test_ef28_move_suggestions_exclude_the_appointment_itself(
    client_for: Client, secretary: User, doctor: User
) -> None:
    moved = busy(doctor, 10, 40)
    busy(doctor, 10)

    response = _patch(client_for(secretary), moved, start=at(10))

    assert response.status_code == 409
    assert starts(response.json()) == ["10:20", "10:40", "11:00"]


def test_ef28_reason_edit_on_past_open_appointment_is_allowed(
    client_for: Client, secretary: User, doctor: User
) -> None:
    start = timezone.now() - timedelta(hours=2)
    appointment = AppointmentFactory.create(
        doctor=doctor, start=start, end=start + timedelta(minutes=20), status=S.CONFIRMED
    )

    response = _patch(client_for(secretary), appointment, reason="Suivi")

    assert response.status_code == 200
    assert response.json()["reason"] == "Suivi"


def test_ef28_patient_cannot_be_changed(client_for: Client, secretary: User, doctor: User) -> None:
    appointment = busy(doctor, 10)
    original = appointment.patient_id

    response = _patch(client_for(secretary), appointment, patient=str(PatientFactory.create().pk))

    assert response.status_code == 200
    appointment.refresh_from_db()
    assert appointment.patient_id == original


def test_ef28_secretary_moves_to_another_doctor(
    client_for: Client, secretary: User, doctor: User, other_doctor: User
) -> None:
    appointment = busy(doctor, 10)

    response = _patch(client_for(secretary), appointment, doctor=str(other_doctor.pk))

    assert response.status_code == 200
    assert response.json()["doctor"] == str(other_doctor.pk)


@pytest.mark.parametrize("status", [S.DONE, S.CANCELLED, S.NO_SHOW])
@pytest.mark.parametrize("change", [{"start": "move"}, {"duration": 30}, {"reason": "Suivi"}])
def test_rg13_final_statuses_cannot_be_modified_or_moved(
    client_for: Client, secretary: User, doctor: User, status: str, change: dict[str, Any]
) -> None:
    appointment = busy(doctor, 10, status=status)
    if "start" in change:
        change = {"start": at(15)}

    response = _patch(client_for(secretary), appointment, **change)

    assert response.status_code == 409
    assert response.json()["code"] == "appointment_locked"


def test_rg26_stale_version_on_patch_returns_409(
    client_for: Client, secretary: User, doctor: User
) -> None:
    appointment = busy(doctor, 10)
    api = client_for(secretary)
    assert _patch(api, appointment, reason="Suivi").status_code == 200

    response = _patch(api, appointment, reason="Contrôle")  # still version 1

    assert response.status_code == 409
    assert response.json()["code"] == "stale_version"
    assert response.json()["modified_by"] == "Salma Idrissi"


def test_ef16_merge_refused_when_appointments_of_both_files_overlap(
    client_for: Client, secretary: User, doctor: User, other_doctor: User
) -> None:
    kept, duplicate = PatientFactory.create(), PatientFactory.create()
    busy(doctor, 10, patient=kept)
    busy(other_doctor, 10, patient=duplicate)

    response = client_for(secretary).post(
        f"/api/patients/{kept.pk}/merge",
        {"source_id": str(duplicate.pk), "source_version": 1, "version": 1, "confirm": True},
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["code"] == "merge_conflict"
    assert Appointment.objects.filter(patient=duplicate).count() == 1


def test_ef16_merge_moves_appointments(client_for: Client, secretary: User, doctor: User) -> None:
    kept, duplicate = PatientFactory.create(), PatientFactory.create()
    moved = busy(doctor, 10, patient=duplicate)

    response = client_for(secretary).post(
        f"/api/patients/{kept.pk}/merge",
        {"source_id": str(duplicate.pk), "source_version": 1, "version": 1, "confirm": True},
        format="json",
    )

    assert response.status_code == 200
    moved.refresh_from_db()
    assert (moved.patient_id, moved.version) == (kept.pk, 2)
