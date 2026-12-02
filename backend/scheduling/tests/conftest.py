from collections.abc import Callable
from typing import Any

import pytest
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from patients.models import Patient
from patients.tests.factories import PatientFactory
from scheduling.tests.factories import open_clinic
from settings_app.models import AppointmentType
from settings_app.tests.factories import AppointmentTypeFactory


@pytest.fixture(autouse=True)
def _open_clinic(request: pytest.FixtureRequest, db: None) -> None:
    # A committed_data test writes from other connections: rows updated here, inside the
    # test transaction, would stay locked and block them.
    if request.node.get_closest_marker("committed_data") is None:
        open_clinic()


@pytest.fixture
def secretary() -> User:
    return UserFactory.create(role=Role.SECRETAIRE, first_name="Salma", last_name="Idrissi")


@pytest.fixture
def doctor() -> User:
    return UserFactory.create(role=Role.MEDECIN, first_name="Karim", last_name="Benali")


@pytest.fixture
def other_doctor() -> User:
    return UserFactory.create(role=Role.MEDECIN, first_name="Nadia", last_name="Tazi")


@pytest.fixture
def manager() -> User:
    return UserFactory.create(role=Role.RESPONSABLE)


@pytest.fixture
def patient() -> Patient:
    return PatientFactory.create(first_name="Youssef", last_name="Amrani")


@pytest.fixture
def consultation_type() -> AppointmentType:
    return AppointmentTypeFactory.create(default_duration=20)


@pytest.fixture
def client_for() -> Callable[[User], APIClient]:
    def build(user: User) -> APIClient:
        api = APIClient()
        api.force_authenticate(user)
        return api

    return build


@pytest.fixture
def book(
    client_for: Callable[[User], APIClient],
    secretary: User,
    doctor: User,
    patient: Patient,
    consultation_type: AppointmentType,
) -> Callable[..., Any]:
    """POST /api/appointments as the secretary, with overridable fields."""

    def post(start: Any, *, as_user: User | None = None, **fields: Any) -> Any:
        payload = {
            "patient": str(fields.pop("patient", patient).pk),
            "doctor": str(fields.pop("doctor", doctor).pk),
            "type": str(fields.pop("type", consultation_type).pk),
            "start": start.isoformat(),
            **fields,
        }
        return client_for(as_user or secretary).post("/api/appointments", payload, format="json")

    return post
