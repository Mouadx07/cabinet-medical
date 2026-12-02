"""Factories of the clinic settings (fictitious data only)."""

from datetime import date
from decimal import Decimal

import factory
from factory.django import DjangoModelFactory

from settings_app.models import Act, AppointmentType, Closure, ClosureKind, DoctorProfile


class ActFactory(DjangoModelFactory[Act]):
    class Meta:
        model = Act

    code = factory.Sequence(lambda n: f"ACT{n:03d}")
    label = factory.Sequence(lambda n: f"Acte de test {n}")
    price = Decimal("200.00")


class AppointmentTypeFactory(DjangoModelFactory[AppointmentType]):
    class Meta:
        model = AppointmentType

    label = factory.Sequence(lambda n: f"Type de test {n}")
    default_duration = 20
    color = "teal"


class ClosureFactory(DjangoModelFactory[Closure]):
    class Meta:
        model = Closure

    kind = ClosureKind.CLOSURE
    start_date = date(2027, 2, 1)
    end_date = date(2027, 2, 2)
    reason = "Travaux"


class DoctorProfileFactory(DjangoModelFactory[DoctorProfile]):
    class Meta:
        model = DoctorProfile

    inpe = "123456789"
