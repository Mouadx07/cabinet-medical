from collections.abc import Callable
from decimal import Decimal
from typing import Any

import pytest
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from billing import services
from billing.models import Invoice
from patients.models import Patient
from patients.tests.factories import PatientFactory
from settings_app.models import Act
from settings_app.tests.factories import ActFactory


@pytest.fixture
def doctor(db: None) -> User:
    return UserFactory.create(role=Role.MEDECIN, first_name="Karim", last_name="Benali")


@pytest.fixture
def secretary(db: None) -> User:
    return UserFactory.create(role=Role.SECRETAIRE, first_name="Hind", last_name="Alaoui")


@pytest.fixture
def manager(db: None) -> User:
    return UserFactory.create(role=Role.RESPONSABLE, first_name="Omar", last_name="Idrissi")


@pytest.fixture
def admin(db: None) -> User:
    return UserFactory.create(role=Role.ADMIN)


@pytest.fixture
def patient(db: None) -> Patient:
    return PatientFactory.create(first_name="Youssef", last_name="Amrani")


@pytest.fixture
def consultation_act(db: None) -> Act:
    return ActFactory.create(code="C", label="Consultation", price=Decimal("200.00"))


@pytest.fixture
def ecg(db: None) -> Act:
    return ActFactory.create(code="ECG", label="Électrocardiogramme", price=Decimal("150.00"))


@pytest.fixture
def make_invoice(
    secretary: User, patient: Patient, consultation_act: Act
) -> Callable[..., Invoice]:
    """A draft (or issued) invoice of `patient` made through the services."""

    def build(
        *,
        lines: list[tuple[Act, int]] | None = None,
        issued: bool = False,
        discount_type: str = "amount",
        discount_value: str = "0",
        **extra: Any,
    ) -> Invoice:
        items = lines if lines is not None else [(consultation_act, 1)]
        invoice = services.create_draft(
            secretary,
            extra.pop("patient", patient),
            lines=[{"act": act, "quantity": quantity} for act, quantity in items],
            discount_type=discount_type,
            discount_value=Decimal(discount_value),
            **extra,
        )
        if issued:
            invoice = services.issue(secretary, invoice, invoice.version)
        return invoice

    return build


@pytest.fixture
def client_for() -> Callable[[User], APIClient]:
    def build(user: User) -> APIClient:
        api = APIClient()
        api.default_format = "json"
        api.force_authenticate(user)
        return api

    return build
