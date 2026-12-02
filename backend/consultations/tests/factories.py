"""Consultations for tests (fictitious data only). Saved directly: the database constraints
still apply (RG-14, RG-15), the services' rules do not."""

from typing import Any

import factory
from django.utils import timezone
from factory.django import DjangoModelFactory

from accounts.models import Role
from accounts.tests.factories import UserFactory
from consultations.models import Amendment, Consultation, ConsultationStatus
from patients.tests.factories import PatientFactory


class ConsultationFactory(DjangoModelFactory[Consultation]):
    class Meta:
        model = Consultation

    patient = factory.SubFactory(PatientFactory)
    doctor = factory.SubFactory(UserFactory, role=Role.MEDECIN)
    status = ConsultationStatus.DRAFT
    visit_reason = "Toux depuis 3 jours"

    @classmethod
    def _adjust_kwargs(cls, **kwargs: Any) -> dict[str, Any]:
        if kwargs.get("status") == ConsultationStatus.FINALIZED and not kwargs.get("finalized_at"):
            kwargs["finalized_at"] = timezone.now()
        return kwargs


class AmendmentFactory(DjangoModelFactory[Amendment]):
    class Meta:
        model = Amendment

    consultation = factory.SubFactory(ConsultationFactory, status=ConsultationStatus.FINALIZED)
    author = factory.SelfAttribute("consultation.doctor")
    text = "Diagnostic corrigé : bronchite aiguë."
    motive = "Erreur de saisie"
