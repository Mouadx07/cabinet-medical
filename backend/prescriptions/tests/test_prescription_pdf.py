"""Prescription PDF (T-38: EF-41, EF-43, ENF-16)."""

import time
from collections.abc import Callable
from typing import Any

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from audit.models import AuditEvent
from consultations.models import Consultation
from documents.tests.pdf_support import pdf_reader, pdf_text, png
from prescriptions.models import Medication, Prescription, PrescriptionStatus
from prescriptions.tests.factories import PrescriptionFactory, PrescriptionLineFactory
from settings_app.models import ClinicSettings
from settings_app.tests.factories import DoctorProfileFactory

NON_DOCTOR_ROLES = [Role.SECRETAIRE, Role.RESPONSABLE, Role.ADMIN]
A5_WIDTH_PT = 419.53


@pytest.fixture
def validated(consultation: Consultation, amoxicillin: Medication) -> Prescription:
    prescription = PrescriptionFactory.create(
        consultation=consultation, status=PrescriptionStatus.VALIDATED, number="ORD-2026-00007"
    )
    PrescriptionLineFactory.create(prescription=prescription, position=1)
    PrescriptionLineFactory.create(
        prescription=prescription,
        position=2,
        medication=amoxicillin,
        dosage="1 g",
        posology="1 comprimé matin et soir",
        duration_days=7,
        quantity=2,
    )
    return prescription


def _pdf(api: APIClient, prescription: Prescription) -> Any:
    return api.get(f"/api/prescriptions/{prescription.pk}/pdf")


def test_ef41_prescription_pdf_shows_header_patient_number_lines_and_doctor(
    doctor_client: APIClient, doctor: User, validated: Prescription
) -> None:
    ClinicSettings.objects.update(
        name="Cabinet Al Amal", address="12 avenue Hassan II", phone="0522123456"
    )
    DoctorProfileFactory.create(
        user=doctor,
        inpe="987654321",
        signature=png(),
        signature_type="image/png",
        stamp=png(rgb=(0, 0, 200)),
        stamp_type="image/png",
    )

    response = doctor_client.get(f"/api/prescriptions/{validated.pk}/pdf")

    assert response.status_code == 200
    assert response["Content-Type"] == "application/pdf"
    assert response["Content-Disposition"] == 'inline; filename="ORD-2026-00007.pdf"'
    assert response["Cache-Control"] == "no-store"
    text = pdf_text(response.content)
    validated_on = f"{timezone.localtime(validated.validated_at):%d/%m/%Y}"
    for expected in (
        "Cabinet Al Amal",
        "12 avenue Hassan II",
        "ORDONNANCE",
        "N° ORD-2026-00007",
        validated_on,
        "AMRANI Youssef",
        validated.consultation.patient.file_number,
        "1. Paracétamol 1 g — comprimé",
        "1 comprimé 3 fois par jour",
        "Pendant 5 jours — Quantité : 1",
        "2. Amoxicilline 1 g — comprimé",
        "Pendant 7 jours — Quantité : 2",
        "Dr Karim Benali",
        "INPE : 987654321",
    ):
        assert expected in text, expected
    page = pdf_reader(response.content).pages[0]
    assert float(page.mediabox.width) == pytest.approx(A5_WIDTH_PT, abs=0.5)  # EF-41: A5
    assert len(page.images) == 2  # signature and stamp


@pytest.mark.parametrize("status", [PrescriptionStatus.DRAFT, PrescriptionStatus.CANCELLED])
def test_ef41_draft_or_cancelled_prescription_is_not_printable(
    doctor_client: APIClient, consultation: Consultation, status: str
) -> None:
    prescription = PrescriptionFactory.create(consultation=consultation, status=status)
    PrescriptionLineFactory.create(prescription=prescription)

    response = _pdf(doctor_client, prescription)

    assert response.status_code == 409
    assert response.json()["code"] == "prescription_not_printable"
    assert not AuditEvent.objects.filter(action="document.print").exists()


@pytest.mark.parametrize("role", NON_DOCTOR_ROLES)
def test_ef43_secretary_cannot_download_a_prescription(
    client_for: Callable[[User], APIClient], validated: Prescription, role: str
) -> None:
    response = _pdf(client_for(UserFactory.create(role=role)), validated)

    assert response.status_code == 403
    assert response["Content-Type"] == "application/json"
    assert not AuditEvent.objects.filter(action="document.print").exists()


def test_ef43_each_prescription_print_is_audited_without_content(
    client_for: Callable[[User], APIClient],
    doctor_client: APIClient,
    doctor: User,
    other_doctor: User,
    validated: Prescription,
) -> None:
    assert _pdf(doctor_client, validated).status_code == 200
    assert _pdf(client_for(other_doctor), validated).status_code == 200  # any doctor (EF-43)

    events = list(AuditEvent.objects.filter(action="document.print").order_by("created_at"))
    assert [event.actor_id for event in events] == [doctor.pk, other_doctor.pk]
    for event in events:
        assert event.resource_id == str(validated.pk)
        assert event.details == {"kind": "prescription", "number": "ORD-2026-00007"}


def test_ef43_unknown_prescription_pdf_returns_404(doctor_client: APIClient) -> None:
    missing = "00000000-0000-4000-8000-000000000000"

    assert doctor_client.get(f"/api/prescriptions/{missing}/pdf").status_code == 404


@pytest.mark.slow
def test_enf16_prescription_pdf_generated_within_2s(
    doctor_client: APIClient, consultation: Consultation
) -> None:
    prescription = PrescriptionFactory.create(
        consultation=consultation, status=PrescriptionStatus.VALIDATED
    )
    for position in range(1, 11):  # a long prescription: 10 lines
        PrescriptionLineFactory.create(prescription=prescription, position=position)
    _pdf(doctor_client, prescription)  # warm-up: fonts and templates load once per process

    started = time.perf_counter()
    response = _pdf(doctor_client, prescription)
    elapsed = time.perf_counter() - started

    assert response.status_code == 200
    assert elapsed <= 2.0, f"PDF generated in {elapsed:.2f} s (ENF-16: ≤ 2 s)"
