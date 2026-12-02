"""CA-03: a conflicting booking is refused, even when the requests arrive at the same time.

The 20 requests run in 20 threads, each with its own database connection, so they must see
committed data: the fixture rows are written (and removed afterwards) by a helper thread in
autocommit mode, outside the test transaction. No transaction=True test, so the reused test
database is never flushed (see conftest.pytest_runtest_setup).
"""

import threading
from collections.abc import Callable
from datetime import datetime, time, timedelta
from typing import Any

import pytest
from django.db import connection
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from patients.models import Patient
from patients.tests.factories import PatientFactory
from scheduling.models import Appointment, AppointmentStatusHistory
from settings_app.availability import unavailability_reason
from settings_app.models import AppointmentType, OpeningHours
from settings_app.tests.factories import AppointmentTypeFactory

pytestmark = [pytest.mark.django_db, pytest.mark.committed_data]

PARALLEL = 20


def _in_thread[T](work: Callable[[], T]) -> T:
    """Run `work` on a fresh connection (autocommit) and close it afterwards."""
    outcome: dict[str, Any] = {}

    def run() -> None:
        try:
            outcome["value"] = work()
        except BaseException as exc:  # re-raised in the test thread
            outcome["error"] = exc
        finally:
            connection.close()

    thread = threading.Thread(target=run)
    thread.start()
    thread.join()
    if "error" in outcome:
        raise outcome["error"]
    return outcome["value"]


def _bookable_start(doctor: User) -> Any:
    """A start next week, inside opening hours, on a day without holiday or closure."""
    zone = timezone.get_current_timezone()
    for offset in range(7, 60):
        day = timezone.localdate() + timedelta(days=offset)
        start = timezone.make_aware(datetime.combine(day, time(10)), zone)
        if unavailability_reason(doctor.id, start, start + timedelta(minutes=20)) is None:
            return start
    raise AssertionError("no bookable day in the next 60 days")


def test_ca03_twenty_parallel_bookings_exactly_one_succeeds() -> None:
    saved_hours = _in_thread(lambda: list(OpeningHours.objects.values()))
    created: dict[str, Any] = {}

    def setup() -> None:
        OpeningHours.objects.update(
            is_open=True, start=time(8), end=time(20), break_start=None, break_end=None
        )
        created["secretary"] = UserFactory.create(role=Role.SECRETAIRE)
        created["doctor"] = UserFactory.create(role=Role.MEDECIN)
        created["type"] = AppointmentTypeFactory.create(default_duration=20)
        # Distinct patients: only the doctor's agenda (RG-08) can make them collide.
        created["patients"] = PatientFactory.create_batch(PARALLEL)
        created["start"] = _bookable_start(created["doctor"])

    def cleanup() -> None:
        doctor = created.get("doctor")
        if doctor is not None:
            ids = list(Appointment.objects.filter(doctor=doctor).values_list("pk", flat=True))
            AppointmentStatusHistory.objects.filter(appointment_id__in=ids).delete()
            Appointment.objects.filter(pk__in=ids).delete()
        Patient.objects.filter(pk__in=[p.pk for p in created.get("patients", [])]).delete()
        if created.get("type") is not None:
            AppointmentType.objects.filter(pk=created["type"].pk).delete()
        User.objects.filter(
            pk__in=[u.pk for u in (created.get("secretary"), doctor) if u is not None]
        ).delete()
        for row in saved_hours:
            OpeningHours.objects.filter(pk=row["id"]).update(
                **{k: v for k, v in row.items() if k != "id"}
            )

    try:
        _in_thread(setup)
        barrier = threading.Barrier(PARALLEL)
        statuses: list[int] = []
        codes: list[str] = []
        lock = threading.Lock()

        def book(patient: Patient) -> None:
            api = APIClient()
            api.force_authenticate(created["secretary"])
            payload = {
                "patient": str(patient.pk),
                "doctor": str(created["doctor"].pk),
                "type": str(created["type"].pk),
                "start": created["start"].isoformat(),
            }
            try:
                barrier.wait(timeout=30)
                response = api.post("/api/appointments", payload, format="json")
                with lock:
                    statuses.append(response.status_code)
                    if response.status_code != 201:
                        codes.append(response.json()["code"])
            finally:
                connection.close()

        threads = [
            threading.Thread(target=book, args=(patient,)) for patient in created["patients"]
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=60)

        assert sorted(statuses) == [201] + [409] * (PARALLEL - 1)
        assert set(codes) == {"slot_conflict"}
        booked = _in_thread(lambda: Appointment.objects.filter(doctor=created["doctor"]).count())
        assert booked == 1
    finally:
        _in_thread(cleanup)
