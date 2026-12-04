from collections.abc import Callable

import pytest
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from consultations.models import Consultation
from consultations.tests.factories import ConsultationFactory
from patients.models import Patient
from patients.tests.factories import PatientFactory
from prescriptions.models import Medication, Prescription
from prescriptions.tests.factories import MedicationFactory, PrescriptionFactory


@pytest.fixture
def doctor(db: None) -> User:
    return UserFactory.create(role=Role.MEDECIN, first_name="Karim", last_name="Benali")


@pytest.fixture
def other_doctor(db: None) -> User:
    return UserFactory.create(role=Role.MEDECIN, first_name="Nadia", last_name="Tazi")


@pytest.fixture
def patient(db: None) -> Patient:
    return PatientFactory.create(first_name="Youssef", last_name="Amrani")


@pytest.fixture
def consultation(doctor: User, patient: Patient) -> Consultation:
    return ConsultationFactory.create(doctor=doctor, patient=patient)


@pytest.fixture
def draft(consultation: Consultation) -> Prescription:
    return PrescriptionFactory.create(consultation=consultation)


@pytest.fixture
def amoxicillin(db: None) -> Medication:
    return MedicationFactory.create(
        dci="Amoxicilline", therapeutic_class="Pénicillines", form="comprimé", strength="1 g"
    )


@pytest.fixture
def paracetamol(db: None) -> Medication:
    return MedicationFactory.create(
        dci="Paracétamol",
        therapeutic_class="Antalgiques non opioïdes",
        form="comprimé",
        strength="1 g",
    )


@pytest.fixture
def client_for() -> Callable[[User], APIClient]:
    def build(user: User) -> APIClient:
        api = APIClient()
        api.default_format = "json"  # the API reads JSON only
        api.force_authenticate(user)
        return api

    return build


@pytest.fixture
def doctor_client(client_for: Callable[[User], APIClient], doctor: User) -> APIClient:
    return client_for(doctor)
