"""Billing cards of the launcher filled by T-40 (D-42, cahier §5.9 « Encaissements »,
« Impayés », mockups Lanceur-secretaire and Lanceur-responsable)."""

from datetime import date, datetime, time, timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from billing import services
from billing.models import Invoice
from consultations.models import Consultation, ConsultationStatus
from consultations.tests.factories import ConsultationFactory
from documents.templatetags.pdf_format import NBSP
from patients.tests.factories import PatientFactory
from scheduling.models import AppointmentStatus
from scheduling.tests.factories import AppointmentFactory
from settings_app.tests.factories import ActFactory

pytestmark = pytest.mark.django_db

DAY = date(2026, 6, 15)  # the test's « today »


def _at(day: date, hour: int, minute: int = 0) -> datetime:
    return timezone.make_aware(datetime.combine(day, time(hour, minute)))


@pytest.fixture(autouse=True)
def _frozen_now(monkeypatch: pytest.MonkeyPatch) -> None:
    now = _at(DAY, 11)
    monkeypatch.setattr(timezone, "now", lambda: now)


@pytest.fixture
def secretary() -> User:
    return UserFactory.create(role=Role.SECRETAIRE)


def _card(user: User, key: str) -> dict[str, str]:
    api = APIClient()
    api.force_authenticate(user)
    cards = {card["key"]: card for card in api.get("/api/home").json()["cards"]}
    return cards[key]


def _issued(user: User, price: str = "200.00") -> Invoice:
    invoice = services.create_draft(
        user, PatientFactory.create(), lines=[{"act": ActFactory.create(price=Decimal(price))}]
    )
    return services.issue(user, invoice, invoice.version)


def _pay(user: User, invoice: Invoice, amount: str, day: date) -> None:
    services.record_payment(user, invoice, amount=Decimal(amount), mode="cash", paid_on=day)


def _finalized_today(first_name: str, last_name: str, hour: int, minute: int) -> Consultation:
    patient = PatientFactory.create(first_name=first_name, last_name=last_name)
    appointment = AppointmentFactory.create(
        patient=patient,
        start=_at(DAY, hour, minute),
        end=_at(DAY, hour, minute) + timedelta(minutes=20),
        status=AppointmentStatus.DONE,
    )
    return ConsultationFactory.create(
        patient=patient,
        doctor=appointment.doctor,
        appointment=appointment,
        status=ConsultationStatus.FINALIZED,
        finalized_at=_at(DAY, hour, minute + 15),
    )


def test_d42_to_invoice_lists_consultations_finalized_today_without_invoice(
    secretary: User,
) -> None:
    _finalized_today("Hind", "Zerouali", 9, 20)
    invoiced = _finalized_today("Sami", "Kadiri", 8, 0)
    services.create_draft(secretary, invoiced.patient, consultation=invoiced)
    archived = _finalized_today("Lina", "Chraibi", 10, 0)
    draft = services.create_draft(secretary, archived.patient, consultation=archived)
    services.archive_draft(secretary, draft, draft.version)  # archived: to invoice again
    ConsultationFactory.create(  # yesterday's: not today's work
        status=ConsultationStatus.FINALIZED, finalized_at=_at(DAY - timedelta(days=1), 17)
    )
    ConsultationFactory.create()  # a draft consultation

    card = _card(secretary, "to_invoice")
    assert (card["value"], card["detail"]) == ("2", "Hind Zerouali · consultation de 09:20")


def test_d42_to_invoice_without_any(secretary: User) -> None:
    card = _card(secretary, "to_invoice")
    assert (card["value"], card["detail"]) == ("0", "Aucune consultation à facturer")


def test_d42_collected_month_compares_with_the_same_days_of_last_month(secretary: User) -> None:
    june = _issued(secretary, "1000.00")
    _pay(secretary, june, "200", date(2026, 6, 1))
    _pay(secretary, june, "100", DAY)
    services.issue_credit_note(
        UserFactory.create(role=Role.RESPONSABLE),
        june,
        amount=Decimal("750"),
        reason="Erreur",
        refund_mode="cash",
    )  # net 250 < 300 paid → 50 refunded today, not deducted (§5.9: Σ payments)
    may = _issued(secretary, "2000.00")
    _pay(secretary, may, "200", date(2026, 5, 10))
    _pay(secretary, may, "900", date(2026, 5, 20))  # after 15 May: not compared

    card = _card(UserFactory.create(role=Role.RESPONSABLE), "collected_month")
    assert card["value"] == f"300,00{NBSP}MAD"
    assert card["detail"] == f"+50{NBSP}% par rapport à mai"


def test_d42_collected_month_without_payments_last_month(secretary: User) -> None:
    _pay(secretary, _issued(secretary), "80", DAY)
    card = _card(UserFactory.create(role=Role.RESPONSABLE), "collected_month")
    assert (card["value"], card["detail"]) == (
        f"80,00{NBSP}MAD",
        "Aucun encaissement à la même date en mai",
    )


def test_d42_unpaid_sums_what_is_left_on_issued_invoices(secretary: User) -> None:
    partly = _issued(secretary, "300.00")
    _pay(secretary, partly, "100", DAY)
    _issued(secretary, "150.00")
    paid = _issued(secretary, "50.00")
    _pay(secretary, paid, "50", DAY)
    services.create_draft(secretary, PatientFactory.create())  # a draft is not due

    card = _card(UserFactory.create(role=Role.RESPONSABLE), "unpaid")
    assert (card["value"], card["detail"]) == (f"350,00{NBSP}MAD", "2 factures")
