import datetime

import factory
from factory.django import DjangoModelFactory

from patients.tests.factories import PatientFactory
from records.models import Allergy, Antecedent, CurrentTreatment


class AntecedentFactory(DjangoModelFactory[Antecedent]):
    class Meta:
        model = Antecedent

    patient = factory.SubFactory(PatientFactory)
    type = "medical"
    label = "Hypertension artérielle"
    date = datetime.date(2015, 3, 1)


class AllergyFactory(DjangoModelFactory[Allergy]):
    class Meta:
        model = Allergy

    patient = factory.SubFactory(PatientFactory)
    substance = "Pénicilline"
    dci_or_class = "Pénicillines"
    type = "drug"
    reaction = "Urticaire"
    severity = "severe"


class CurrentTreatmentFactory(DjangoModelFactory[CurrentTreatment]):
    class Meta:
        model = CurrentTreatment

    patient = factory.SubFactory(PatientFactory)
    medication = "Amlodipine 5 mg"
    dosage = "1 comprimé le matin"
    start_date = datetime.date(2026, 1, 10)
