"""Appointments for tests (fictitious data only) and an always-open clinic."""

from datetime import date, datetime, time, timedelta
from typing import Any

import factory
from django.utils import timezone
from factory.django import DjangoModelFactory

from accounts.models import Role
from accounts.tests.factories import UserFactory
from patients.tests.factories import PatientFactory
from scheduling.models import Appointment, AppointmentStatus
from settings_app.models import Closure, OpeningHours
from settings_app.tests.factories import AppointmentTypeFactory


def open_clinic(
    start: time = time(8), end: time = time(20), break_start: time | None = None
) -> None:
    """Every weekday open (no break unless asked), no holiday nor closure: RG-09 never gets in
    the way of a test that is about something else."""
    break_end = time(break_start.hour + 1, break_start.minute) if break_start else None
    OpeningHours.objects.update(
        is_open=True, start=start, end=end, break_start=break_start, break_end=break_end
    )
    Closure.objects.update(is_active=False)


def future_day(days: int = 7) -> date:
    return timezone.localdate() + timedelta(days=days)


def at(hour: int, minute: int = 0, day: date | None = None) -> datetime:
    """An aware Africa/Casablanca datetime, by default a week ahead."""
    return timezone.make_aware(
        datetime.combine(day or future_day(), time(hour, minute)),
        timezone.get_current_timezone(),
    )


class AppointmentFactory(DjangoModelFactory[Appointment]):
    """Saved directly (bypasses the services: no slot check, no history). The database
    constraints still apply."""

    class Meta:
        model = Appointment

    patient = factory.SubFactory(PatientFactory)
    doctor = factory.SubFactory(UserFactory, role=Role.MEDECIN)
    type = factory.SubFactory(AppointmentTypeFactory)
    start = factory.LazyFunction(lambda: at(10))
    end = factory.LazyAttribute(lambda o: o.start + timedelta(minutes=20))
    status = AppointmentStatus.SCHEDULED

    @classmethod
    def _adjust_kwargs(cls, **kwargs: Any) -> dict[str, Any]:
        if kwargs.get("status") == AppointmentStatus.CANCELLED and not kwargs.get("cancel_reason"):
            kwargs["cancel_reason"] = "Empêchement"
        return kwargs
