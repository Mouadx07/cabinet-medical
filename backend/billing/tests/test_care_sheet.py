"""Pre-filled care sheet PDF (EF-65, M-14, D-60, D-11, EF-57)."""

import io
from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal

import pytest
from django.utils import timezone
from pypdf import PdfReader
from rest_framework.test import APIClient

from accounts.models import User
from audit.models import AuditAction, AuditEvent
from billing import services
from billing.models import Invoice
from consultations.models import ConsultationStatus
from consultations.tests.factories import ConsultationFactory
from patients.models import Patient
from settings_app.models import Act
from settings_app.tests.factories import DoctorProfileFactory

pytestmark = pytest.mark.django_db


def as_user(user: User) -> APIClient:
    api = APIClient()
    api.force_authenticate(user)
    return api


def path(invoice: Invoice) -> str:
    return f"/api/invoices/{invoice.pk}/care-sheet"


def pdf_text(content: bytes) -> str:
    return " ".join(page.extract_text() for page in PdfReader(io.BytesIO(content)).pages)


@pytest.fixture
def covered(patient: Patient) -> Patient:
    patient.coverage_organism = "CNOPS"
    patient.registration_number = "987654321"
    patient.cin = "AB123456"
    patient.is_ald = True
    patient.save()
    return patient


@pytest.fixture
def consulted(covered: Patient, doctor: User, make_invoice: Callable[..., Invoice]) -> Invoice:
    """An issued invoice of a finalized consultation with distinctive clinical text."""
    DoctorProfileFactory.create(user=doctor, inpe="111222333")
    consultation = ConsultationFactory.create(
        patient=covered,
        doctor=doctor,
        status=ConsultationStatus.FINALIZED,
        date=datetime(2026, 11, 20, 10, 0, tzinfo=UTC),
        visit_reason="MotifTemoinZ9",
        anamnesis="AnamneseTemoinZ9",
        diagnosis="DiagnosticTemoinZ9",
        plan="ConduiteTemoinZ9",
    )
    return make_invoice(issued=True, consultation=consultation)


def test_ef65_care_sheet_prefilled_from_consultation_and_invoice(
    consulted: Invoice, secretary: User
) -> None:
    response = as_user(secretary).get(path(consulted))

    assert consulted.number is not None
    assert response.status_code == 200, response.content
    assert response["Content-Type"] == "application/pdf"
    assert f"feuille-de-soins-{consulted.number}.pdf" in response["Content-Disposition"]
    text = pdf_text(response.content)
    for expected in (
        "FEUILLE DE SOINS",
        "AMRANI Youssef",
        "CNOPS",
        "987654321",
        "AB123456",
        "Dr Karim Benali",
        "111222333",
        "20/11/2026",
        "Consultation",
        consulted.number,
        "Signature et cachet du médecin",
    ):
        assert expected in text, expected
    assert "ALD) Oui" in text.replace("\n", " ")


def test_ef65_care_sheet_has_no_clinical_content(consulted: Invoice, doctor: User) -> None:
    text = pdf_text(as_user(doctor).get(path(consulted)).content)

    for secret in ("MotifTemoinZ9", "AnamneseTemoinZ9", "DiagnosticTemoinZ9", "ConduiteTemoinZ9"):
        assert secret not in text


def test_ef65_care_sheet_without_consultation_leaves_doctor_blank(
    covered: Patient, secretary: User, make_invoice: Callable[..., Invoice]
) -> None:
    invoice = make_invoice(issued=True)

    response = as_user(secretary).get(path(invoice))

    assert response.status_code == 200, response.content
    text = pdf_text(response.content)
    assert "Dr " not in text
    assert invoice.issued_at is not None
    issued_on = timezone.localtime(invoice.issued_at).strftime("%d/%m/%Y")
    assert f"Date des soins {issued_on}" in text  # no consultation: the issue date


def test_ef65_care_sheet_total_is_net_of_credit_notes(
    covered: Patient, secretary: User, doctor: User, make_invoice: Callable[..., Invoice]
) -> None:
    invoice = make_invoice(issued=True)
    services.issue_credit_note(doctor, invoice, amount=Decimal("50.00"), reason="Geste")

    text = pdf_text(as_user(secretary).get(path(invoice)).content)

    assert "150,00" in text


def test_ef65_care_sheet_draft_409(
    covered: Patient, secretary: User, make_invoice: Callable[..., Invoice]
) -> None:
    response = as_user(secretary).get(path(make_invoice()))

    assert response.status_code == 409
    assert response.json()["code"] == "invoice_not_issued"


def test_ef65_care_sheet_cancelled_409(
    covered: Patient, secretary: User, doctor: User, make_invoice: Callable[..., Invoice]
) -> None:
    invoice = make_invoice(issued=True)
    services.issue_credit_note(doctor, invoice, amount=invoice.total, reason="Erreur")

    response = as_user(secretary).get(path(invoice))

    assert response.status_code == 409
    assert response.json()["code"] == "invoice_cancelled"


def test_ef65_care_sheet_uncovered_409(
    patient: Patient, secretary: User, make_invoice: Callable[..., Invoice]
) -> None:
    patient.coverage_organism = "NONE"
    patient.save()

    response = as_user(secretary).get(path(make_invoice(issued=True)))

    assert response.status_code == 409
    body = response.json()
    assert body["code"] == "patient_not_covered"
    assert "couverture" in body["message"]


def test_ef65_care_sheet_print_audited(consulted: Invoice, secretary: User) -> None:
    as_user(secretary).get(path(consulted))

    event = AuditEvent.objects.get(action=AuditAction.DOCUMENT_PRINT, resource_id=str(consulted.pk))
    assert event.actor == secretary
    assert event.details == {"kind": "care_sheet", "number": consulted.number}


def test_ef65_refused_print_is_not_audited(
    covered: Patient, secretary: User, make_invoice: Callable[..., Invoice]
) -> None:
    as_user(secretary).get(path(make_invoice()))

    assert not AuditEvent.objects.filter(action=AuditAction.DOCUMENT_PRINT).exists()


@pytest.mark.parametrize(
    ("user_fixture", "expected"),
    [("doctor", 200), ("secretary", 200), ("manager", 403), ("admin", 403)],
)
def test_ef65_care_sheet_permissions(
    request: pytest.FixtureRequest,
    consulted: Invoice,
    consultation_act: Act,
    user_fixture: str,
    expected: int,
) -> None:
    response = as_user(request.getfixturevalue(user_fixture)).get(path(consulted))

    assert response.status_code == expected
