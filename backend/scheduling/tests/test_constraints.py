"""What the database itself refuses (RG-08, RG-10, RG-11, EF-29), whatever the code path."""

from datetime import timedelta

import pytest
from django.db import IntegrityError, transaction

from accounts.models import Role
from accounts.tests.factories import UserFactory
from patients.tests.factories import PatientFactory
from scheduling.models import DOCTOR_OVERLAP, PATIENT_OVERLAP, Appointment, AppointmentStatus
from scheduling.tests.factories import AppointmentFactory, at

pytestmark = pytest.mark.django_db

S = AppointmentStatus


def _insert(**kwargs: object) -> Appointment:
    with transaction.atomic():
        return AppointmentFactory.create(**kwargs)


def test_rg08_database_rejects_overlapping_appointment_same_doctor() -> None:
    doctor = UserFactory.create(role=Role.MEDECIN)
    _insert(doctor=doctor, start=at(10), end=at(10, 30))

    with pytest.raises(IntegrityError, match=DOCTOR_OVERLAP):
        _insert(doctor=doctor, start=at(10, 25), end=at(10, 45))


def test_rg08_database_allows_adjacent_slots_and_cancelled_overlaps() -> None:
    doctor = UserFactory.create(role=Role.MEDECIN)
    _insert(doctor=doctor, start=at(10), end=at(10, 30))

    _insert(doctor=doctor, start=at(10, 30), end=at(10, 50))
    _insert(doctor=doctor, start=at(9, 40), end=at(10))
    _insert(doctor=doctor, start=at(10), end=at(10, 30), status=S.CANCELLED)

    assert Appointment.objects.filter(doctor=doctor).count() == 4


def test_rg11_database_rejects_patient_overlap_across_doctors() -> None:
    patient = PatientFactory.create()
    _insert(patient=patient, start=at(10), end=at(10, 30))

    with pytest.raises(IntegrityError, match=PATIENT_OVERLAP):
        _insert(patient=patient, start=at(10, 10), end=at(10, 20))


@pytest.mark.parametrize("minutes", [4, 121, 0])
def test_rg10_database_rejects_duration_outside_5_120(minutes: int) -> None:
    with pytest.raises(IntegrityError, match="appointment_duration_5_120"):
        _insert(start=at(10), end=at(10) + timedelta(minutes=minutes))


def test_ef29_database_rejects_cancellation_without_reason() -> None:
    appointment = _insert(start=at(10), end=at(10, 20))

    with (
        pytest.raises(IntegrityError, match="appointment_cancel_reason_required"),
        transaction.atomic(),
    ):
        Appointment.objects.filter(pk=appointment.pk).update(status=S.CANCELLED)
