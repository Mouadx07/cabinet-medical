"""Prescriptions for tests (fictitious data only). Saved directly: the database constraints
still apply (RG-17 status/number, quantity ≥ 1), the services' rules do not."""

from typing import Any

import factory
from django.utils import timezone
from factory.django import DjangoModelFactory

from consultations.tests.factories import ConsultationFactory
from prescriptions.models import (
    Medication,
    Prescription,
    PrescriptionLine,
    PrescriptionStatus,
    PrescriptionTemplate,
    TemplateLine,
)


class MedicationFactory(DjangoModelFactory[Medication]):
    class Meta:
        model = Medication
        django_get_or_create = ("dci", "form", "strength")

    dci = "Amoxicilline"
    therapeutic_class = "Pénicillines"
    form = "comprimé"
    strength = "1 g"


class PrescriptionFactory(DjangoModelFactory[Prescription]):
    class Meta:
        model = Prescription

    consultation = factory.SubFactory(ConsultationFactory)
    doctor = factory.SelfAttribute("consultation.doctor")
    status = PrescriptionStatus.DRAFT

    @classmethod
    def _adjust_kwargs(cls, **kwargs: Any) -> dict[str, Any]:
        if kwargs.get("status") == PrescriptionStatus.VALIDATED:
            kwargs.setdefault("number", "ORD-2026-09999")
            kwargs.setdefault("validated_at", timezone.now())
        if kwargs.get("status") == PrescriptionStatus.CANCELLED:
            kwargs.setdefault("cancelled_at", timezone.now())
            kwargs.setdefault("cancel_reason", "Erreur de patient")
        return kwargs


class PrescriptionLineFactory(DjangoModelFactory[PrescriptionLine]):
    class Meta:
        model = PrescriptionLine

    prescription = factory.SubFactory(PrescriptionFactory)
    position = factory.Sequence(lambda n: n + 1)
    medication = factory.SubFactory(
        MedicationFactory, dci="Paracétamol", therapeutic_class="Antalgiques non opioïdes"
    )
    dosage = "1 g"
    form = "comprimé"
    posology = "1 comprimé 3 fois par jour"
    duration_days = 5
    quantity = 1


class PrescriptionTemplateFactory(DjangoModelFactory[PrescriptionTemplate]):
    class Meta:
        model = PrescriptionTemplate

    doctor = factory.SubFactory("accounts.tests.factories.UserFactory", role="MEDECIN")
    name = factory.Sequence(lambda n: f"Angine {n}")


class TemplateLineFactory(DjangoModelFactory[TemplateLine]):
    class Meta:
        model = TemplateLine

    template = factory.SubFactory(PrescriptionTemplateFactory)
    position = factory.Sequence(lambda n: n + 1)
    medication = factory.SubFactory(MedicationFactory)
    posology = "1 comprimé matin et soir"
    duration_days = 7
    quantity = 2
