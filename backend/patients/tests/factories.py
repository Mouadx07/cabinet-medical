import datetime

import factory
from factory.django import DjangoModelFactory

from patients.models import Patient, Sex


class PatientFactory(DjangoModelFactory[Patient]):
    """A fictitious patient saved directly (bypasses the service: no counter, no audit).

    File numbers use year 1999 so they never collide with the counter of the current year.
    """

    class Meta:
        model = Patient

    file_number = factory.Sequence(lambda n: f"P-1999-{n:05d}")
    last_name = factory.Sequence(lambda n: f"Patient{n}")
    first_name = "Amina"
    sex = Sex.FEMALE
    birth_date = datetime.date(1990, 5, 17)
    phone = "0612345678"
