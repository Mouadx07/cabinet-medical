"""Reading the agenda (EF-25, EF-26, D-10, D-46, D-48)."""

from collections.abc import Callable
from datetime import time, timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils.dateparse import parse_datetime
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from patients.models import Patient
from patients.tests.factories import PatientFactory
from scheduling import services
from scheduling.models import AppointmentStatus
from scheduling.tests.factories import AppointmentFactory, at, future_day, open_clinic
from settings_app.models import ClosureKind
from settings_app.tests.factories import AppointmentTypeFactory, ClosureFactory

pytestmark = pytest.mark.django_db

Client = Callable[[User], APIClient]
S = AppointmentStatus
EMBEDDED_PATIENT = {"id", "file_number", "first_name", "last_name"}
APPOINTMENT_FIELDS = {
    "id",
    "patient",
    "doctor",
    "doctor_name",
    "type",
    "type_label",
    "type_color",
    "start",
    "end",
    "duration",
    "reason",
    "status",
    "cancel_reason",
    "arrived_at",
    "called_at",
    "created_at",
    "updated_at",
    "version",
}


def test_ef25_list_filters_doctor_patient_status_period(
    client_for: Client, secretary: User, doctor: User, other_doctor: User, patient: Patient
) -> None:
    day = future_day()
    mine = AppointmentFactory.create(doctor=doctor, patient=patient, start=at(9), end=at(9, 20))
    confirmed = AppointmentFactory.create(
        doctor=doctor, status=S.CONFIRMED, start=at(10), end=at(10, 20)
    )
    other = AppointmentFactory.create(doctor=other_doctor, start=at(9), end=at(9, 20))
    later = at(9, day=day + timedelta(days=3))
    AppointmentFactory.create(doctor=doctor, start=later, end=later + timedelta(minutes=20))
    api = client_for(secretary)

    def ids(query: str) -> list[str]:
        response = api.get(f"/api/appointments?{query}")
        assert response.status_code == 200, response.content
        return [row["id"] for row in response.json()["results"]]

    period = f"date_from={day}&date_to={day}"
    assert ids(f"doctor={doctor.pk}&{period}") == [str(mine.pk), str(confirmed.pk)]
    assert ids(f"patient={patient.pk}") == [str(mine.pk)]
    assert ids(f"status={S.CONFIRMED}") == [str(confirmed.pk)]
    both = ids(f"status={S.CONFIRMED}&status={S.SCHEDULED}&{period}")
    assert set(both) == {str(mine.pk), str(confirmed.pk), str(other.pk)}
    assert both[-1] == str(confirmed.pk)  # sorted by start


def test_ef25_list_is_paginated_by_25(client_for: Client, secretary: User) -> None:
    for minute in range(0, 130, 5):
        start = at(8) + timedelta(minutes=minute)
        AppointmentFactory.create(start=start, end=start + timedelta(minutes=5))

    body = client_for(secretary).get("/api/appointments").json()

    assert body["count"] == 26
    assert len(body["results"]) == 25


def test_ef25_calendar_returns_the_window_unpaginated(
    client_for: Client, secretary: User, doctor: User
) -> None:
    day = future_day()
    inside = [
        AppointmentFactory.create(doctor=doctor, start=at(h, day=day), end=at(h, 20, day=day))
        for h in range(8, 20)
    ] + [
        AppointmentFactory.create(start=at(h, day=day), end=at(h, 20, day=day))
        for h in range(8, 20)
    ]
    after = at(9, day=day + timedelta(days=1))
    AppointmentFactory.create(start=after, end=after + timedelta(minutes=20))

    response = client_for(secretary).get(f"/api/appointments/calendar?start={day}&end={day}")

    assert response.status_code == 200
    assert isinstance(response.json(), list)
    assert {row["id"] for row in response.json()} == {str(a.pk) for a in inside}
    assert len(response.json()) == 24  # more than one page (D-48)
    # + the waiting room's billing chips for the secretary (EF-31, T-50).
    assert set(response.json()[0]) == APPOINTMENT_FIELDS | {"consultation", "invoice"}

    mine = client_for(secretary).get(
        f"/api/appointments/calendar?start={day}&end={day}&doctor={doctor.pk}"
    )
    assert len(mine.json()) == 12


@pytest.mark.parametrize(("days", "status"), [(42, 200), (43, 400)])
def test_ef25_calendar_range_over_42_days_returns_400(
    client_for: Client, secretary: User, days: int, status: int
) -> None:
    start = future_day()
    end = start + timedelta(days=days - 1)

    response = client_for(secretary).get(f"/api/appointments/calendar?start={start}&end={end}")

    assert response.status_code == status
    if status == 400:
        assert response.json()["code"] == "calendar_range_too_large"


def test_ef25_calendar_rejects_reversed_range(client_for: Client, secretary: User) -> None:
    start = future_day()

    response = client_for(secretary).get(
        f"/api/appointments/calendar?start={start}&end={start - timedelta(days=1)}"
    )

    assert response.status_code == 400
    assert response.json()["code"] == "invalid_range"


def test_ef25_calendar_caps_rows(
    client_for: Client, secretary: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(services, "CALENDAR_MAX_ROWS", 2)
    for hour in (9, 10, 11):
        AppointmentFactory.create(start=at(hour), end=at(hour, 20))
    day = future_day()

    response = client_for(secretary).get(f"/api/appointments/calendar?start={day}&end={day}")

    assert response.status_code == 400
    assert response.json()["code"] == "calendar_too_many_rows"


def test_ef25_availability_reports_open_busy_and_closed_days(
    client_for: Client, secretary: User, doctor: User
) -> None:
    open_clinic(start=time(9), end=time(18), break_start=time(13))
    day = future_day()
    AppointmentFactory.create(doctor=doctor, start=at(10, day=day), end=at(10, 30, day=day))
    AppointmentFactory.create(
        doctor=doctor, status=S.CANCELLED, start=at(11, day=day), end=at(11, 20, day=day)
    )
    leave = day + timedelta(days=1)
    ClosureFactory.create(kind=ClosureKind.LEAVE, start_date=leave, end_date=leave, doctor=doctor)

    response = client_for(secretary).get(
        f"/api/agenda/availability?doctor={doctor.pk}&start={day}&end={leave}"
    )

    assert response.status_code == 200
    first, second = response.json()["days"]
    assert first["date"] == str(day)
    assert first["closed_reason"] is None
    assert [(parse_datetime(i["start"]), parse_datetime(i["end"])) for i in first["open"]] == [
        (at(9, day=day), at(13, day=day)),
        (at(14, day=day), at(18, day=day)),
    ]
    assert [(parse_datetime(b["start"]), parse_datetime(b["end"])) for b in first["busy"]] == [
        (at(10, day=day), at(10, 30, day=day))
    ]
    assert second == {
        "date": str(leave),
        "open": [],
        "closed_reason": "doctor_on_leave",
        "busy": [],
    }


def test_enf11_availability_reads_the_range_in_constant_queries(
    client_for: Client, secretary: User, doctor: User, django_assert_max_num_queries
) -> None:
    """T-58: closures, opening hours and appointments are read once for the whole range, not
    once per day (it was 5 queries a day: 34 for a week, 210 for 42 days)."""
    open_clinic(start=time(9), end=time(18), break_start=time(13))
    first = future_day()
    last = first + timedelta(days=41)
    for offset in range(0, 42, 3):
        day = first + timedelta(days=offset)
        AppointmentFactory.create(doctor=doctor, start=at(10, day=day), end=at(10, 30, day=day))
    ClosureFactory.create(kind=ClosureKind.LEAVE, start_date=last, end_date=last, doctor=doctor)
    api = client_for(secretary)

    with django_assert_max_num_queries(8):
        response = api.get(f"/api/agenda/availability?doctor={doctor.pk}&start={first}&end={last}")

    days = response.json()["days"]
    assert len(days) == 42
    assert sum(len(d["busy"]) for d in days) == 14
    assert days[-1]["closed_reason"] == "doctor_on_leave"


def test_enf11_calendar_reads_its_patients_by_key_not_by_a_join(
    client_for: Client, secretary: User, doctor: User
) -> None:
    """T-58: joined, the planner hash-joined the whole patients table (10 000 files) for a
    week of appointments; the page's patients are read by primary key instead."""
    day = future_day()
    booked = [
        AppointmentFactory.create(doctor=doctor, start=at(h, day=day), end=at(h, 20, day=day))
        for h in range(8, 14)
    ]
    api = client_for(secretary)

    with CaptureQueriesContext(connection) as queries:
        response = api.get(f"/api/appointments/calendar?start={day}&end={day}")

    rows = {row["id"]: row for row in response.json()}
    for appointment in booked:
        patient = rows[str(appointment.pk)]["patient"]
        assert patient == {
            "id": str(appointment.patient.pk),
            "file_number": appointment.patient.file_number,
            "first_name": appointment.patient.first_name,
            "last_name": appointment.patient.last_name,
        }
    calendar = [q["sql"] for q in queries if 'FROM "scheduling_appointment"' in q["sql"]]
    assert len(calendar) == 1
    assert '"patients_patient"' not in calendar[0].split("FROM", 1)[1].split("WHERE", 1)[0]
    patients = [q["sql"] for q in queries if 'FROM "patients_patient"' in q["sql"]]
    assert len(patients) == 1
    assert '"patients_patient"."id") IN' in patients[0]


def test_ef25_availability_requires_doctor_and_bounded_range(
    client_for: Client, secretary: User, doctor: User
) -> None:
    day = future_day()
    api = client_for(secretary)

    no_doctor = api.get(f"/api/agenda/availability?start={day}&end={day}")
    too_long = api.get(
        f"/api/agenda/availability?doctor={doctor.pk}&start={day}&end={day + timedelta(days=42)}"
    )

    assert no_doctor.status_code == 400
    assert too_long.json()["code"] == "calendar_range_too_large"


def test_ef26_appointment_types_list_only_active(client_for: Client, secretary: User) -> None:
    active = AppointmentTypeFactory.create(label="Téléconsultation", default_duration=15)
    AppointmentTypeFactory.create(label="Ancien type", is_active=False)

    response = client_for(secretary).get("/api/appointment-types")

    assert response.status_code == 200
    rows = response.json()["results"]
    labels = [row["label"] for row in rows]
    assert "Téléconsultation" in labels
    assert "Ancien type" not in labels
    row = next(row for row in rows if row["id"] == str(active.pk))
    expected = {"id": str(active.pk), "label": "Téléconsultation", "default_duration": 15}
    assert row == {**expected, "color": "teal"}


def test_d10_responsable_appointment_json_has_no_patient_contact_or_clinical_fields(
    client_for: Client, manager: User
) -> None:
    patient = PatientFactory.create(email="patient@example.test", cin="AB123456")
    appointment = AppointmentFactory.create(patient=patient, start=at(10), end=at(10, 20))
    api = client_for(manager)
    day = future_day()

    listed = api.get("/api/appointments").json()["results"][0]
    detail = api.get(f"/api/appointments/{appointment.pk}").json()
    calendar = api.get(f"/api/appointments/calendar?start={day}&end={day}").json()[0]

    for body in (listed, detail, calendar):
        assert set(body["patient"]) == EMBEDDED_PATIENT
        assert set(body) - {"history"} == APPOINTMENT_FIELDS
        flat = str(body)
        for value in (patient.phone, patient.email, patient.cin or "", str(patient.birth_date)):
            assert value not in flat


def test_d10_responsable_cannot_book(book, manager: User) -> None:
    assert book(at(10), as_user=manager).status_code == 403


def test_d46_patient_shows_next_appointment(
    client_for: Client, secretary: User, patient: Patient
) -> None:
    AppointmentFactory.create(patient=patient, status=S.CANCELLED, start=at(9), end=at(9, 20))
    AppointmentFactory.create(patient=patient, start=at(11), end=at(11, 20))
    AppointmentFactory.create(patient=patient, status=S.CONFIRMED, start=at(10), end=at(10, 20))
    api = client_for(secretary)

    detail = api.get(f"/api/patients/{patient.pk}").json()
    listed = next(
        row for row in api.get("/api/patients").json()["results"] if row["id"] == str(patient.pk)
    )

    assert parse_datetime(detail["next_appointment_at"]) == at(10)
    assert parse_datetime(listed["next_appointment_at"]) == at(10)


def test_d46_patient_without_upcoming_appointment_has_null(
    client_for: Client, secretary: User, patient: Patient
) -> None:
    body = client_for(secretary).get(f"/api/patients/{patient.pk}").json()

    assert body["next_appointment_at"] is None


def test_ef25_agenda_doctors_lists_only_active_doctors(
    client_for: Client, secretary: User, doctor: User, other_doctor: User, manager: User
) -> None:
    UserFactory.create(role=Role.MEDECIN, first_name="Ancien", last_name="Médecin", is_active=False)
    UserFactory.create(role=Role.ADMIN, first_name="Admin", last_name="Technique")

    response = client_for(secretary).get("/api/agenda/doctors")

    assert response.status_code == 200
    body = response.json()
    assert body["count"] == 2
    assert body["results"] == [
        {"id": str(doctor.pk), "full_name": "Karim Benali"},
        {"id": str(other_doctor.pk), "full_name": "Nadia Tazi"},
    ]


def test_ef25_calendar_availability_and_list_accept_last_representable_day(
    client_for: Client, secretary: User, doctor: User
) -> None:
    """T-50 A-02: 31/12/9999 overflowed `day_bounds` (day + 1) into an unhandled 500."""
    api = client_for(secretary)
    last = "9999-12-31"

    responses = [
        api.get(f"/api/agenda/availability?doctor={doctor.pk}&start={last}&end={last}"),
        api.get(f"/api/appointments/calendar?start={last}&end={last}"),
        api.get(f"/api/appointments?date_from={last}&date_to={last}"),
        api.get(f"/api/appointments?date_from=0001-01-01&date_to={last}"),
    ]

    assert [response.status_code for response in responses] == [200, 200, 200, 200]
