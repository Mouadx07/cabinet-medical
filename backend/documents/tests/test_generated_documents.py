"""Certificates and referral letters (T-38: EF-42, EF-43, RG-16, EF-57, D-53) and the billing
PDF templates used by T-40 (EF-46 → EF-48)."""

from collections.abc import Callable
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import pytest
from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from audit.models import AuditEvent
from consultations.models import Consultation
from consultations.tests.factories import ConsultationFactory
from documents import pdf
from documents.models import Document
from documents.templatetags.pdf_format import NBSP, jjmmaaaa, mad
from documents.tests.factories import AttachmentFactory
from documents.tests.pdf_support import pdf_reader, pdf_text, png
from patients.models import Patient, PatientStatus
from records.tests.conftest import NON_DOCTOR_ROLES
from settings_app.models import ClinicSettings
from settings_app.tests.factories import DoctorProfileFactory

APTITUDE = {"type": "certificate_aptitude", "purpose": "la pratique du football"}
SICK_LEAVE = {"type": "certificate_sick_leave", "leave_start": "2026-12-04", "leave_days": 3}
LETTER = {
    "type": "referral_letter",
    "recipient": "Confrère cardiologue",
    "body": "Souffle systolique découvert à l’examen, avis souhaité.",
}


def _year() -> int:
    return timezone.localtime().year


@pytest.fixture
def clinic(db: None) -> ClinicSettings:
    clinic = ClinicSettings.objects.get()
    clinic.name = "Cabinet Al Amal"
    clinic.address = "12 avenue Hassan II, Casablanca"
    clinic.phone = "0522123456"
    clinic.document_mentions = "Sur rendez-vous"
    clinic.logo = png(rgb=(200, 20, 20))
    clinic.logo_type = "image/png"
    clinic.save()
    return clinic


@pytest.fixture
def signed_doctor(doctor: User) -> User:
    DoctorProfileFactory.create(
        user=doctor,
        inpe="123456789",
        signature=png(rgb=(0, 0, 0)),
        signature_type="image/png",
        stamp=png(rgb=(0, 0, 200)),
        stamp_type="image/png",
    )
    return doctor


@pytest.fixture
def consultation(doctor: User, patient: Patient) -> Consultation:
    return ConsultationFactory.create(doctor=doctor, patient=patient)


def _url(consultation: Consultation) -> str:
    return f"/api/consultations/{consultation.pk}/documents"


def _issue(api: APIClient, consultation: Consultation, payload: dict[str, Any]) -> Any:
    return api.post(_url(consultation), payload, format="json")


def _print(api: APIClient, document_id: Any) -> Any:
    return api.get(f"/api/documents/{document_id}/pdf")


# --- Issue (EF-42) ------------------------------------------------------------------------


def test_ef42_issue_aptitude_certificate_numbered_and_rendered(
    doctor_client: APIClient,
    consultation: Consultation,
    clinic: ClinicSettings,
    signed_doctor: User,
) -> None:
    response = _issue(doctor_client, consultation, APTITUDE)

    assert response.status_code == 201, response.json()
    body = response.json()
    assert body["number"] == f"CRT-{_year()}-00001"
    assert body["type"] == "certificate_aptitude"
    assert body["consultation"] == str(consultation.pk)
    assert body["patient"] == str(consultation.patient_id)
    printed = _print(doctor_client, body["id"])
    assert printed.status_code == 200
    assert printed["Content-Type"] == "application/pdf"
    assert printed["Cache-Control"] == "no-store"
    text = pdf_text(printed.content)
    for expected in (
        "Cabinet Al Amal",
        "12 avenue Hassan II, Casablanca",
        "0522123456",
        "CERTIFICAT MÉDICAL D’APTITUDE",
        f"CRT-{_year()}-00001",
        f"{timezone.localdate():%d/%m/%Y}",
        "AMRANI Youssef",
        consultation.patient.file_number,
        "la pratique du football",
        "Dr Karim Benali",
        "INPE : 123456789",
        "Sur rendez-vous",
    ):
        assert expected in text, expected


def test_ef42_sick_leave_certificate_shows_days_and_dates(
    doctor_client: APIClient, consultation: Consultation
) -> None:
    response = _issue(doctor_client, consultation, SICK_LEAVE)

    assert response.status_code == 201, response.json()
    assert response.json()["leave_days"] == 3
    assert response.json()["leave_end"] == "2026-12-06"
    text = pdf_text(_print(doctor_client, response.json()["id"]).content)
    assert "CERTIFICAT D’ARRÊT DE TRAVAIL" in text
    assert "3 jours" in text
    assert "du 04/12/2026 au 06/12/2026 inclus" in text


def test_ef42_referral_letter_rendered_with_recipient(
    doctor_client: APIClient, consultation: Consultation
) -> None:
    response = _issue(doctor_client, consultation, LETTER)

    assert response.status_code == 201, response.json()
    assert response.json()["number"] == f"LET-{_year()}-00001"
    text = pdf_text(_print(doctor_client, response.json()["id"]).content)
    assert "LETTRE D’ORIENTATION" in text
    assert "Confrère cardiologue" in text
    assert "Souffle systolique découvert à l’examen, avis souhaité." in text


@pytest.mark.parametrize(
    ("payload", "fields"),
    [
        ({"type": "certificate_aptitude"}, {"purpose"}),
        ({"type": "certificate_aptitude", "purpose": "   "}, {"purpose"}),
        ({"type": "certificate_sick_leave", "leave_days": 3}, {"leave_start"}),
        ({"type": "certificate_sick_leave", "leave_start": "2026-12-04"}, {"leave_days"}),
        ({**SICK_LEAVE, "leave_days": 0}, {"leave_days"}),
        ({**SICK_LEAVE, "leave_days": 366}, {"leave_days"}),
        ({"type": "referral_letter", "recipient": "Cardiologue"}, {"body"}),
        ({"type": "referral_letter"}, {"recipient", "body"}),
        ({"type": "attachment"}, {"type"}),
        ({**LETTER, "body": "x" * 2001}, {"body"}),
    ],
)
def test_ef42_issue_validation_errors(
    doctor_client: APIClient, consultation: Consultation, payload: dict[str, Any], fields: set[str]
) -> None:
    response = _issue(doctor_client, consultation, payload)

    assert response.status_code == 400
    assert set(response.json()["fields"]) == fields
    assert not Document.objects.exists()


def test_ef42_fields_of_another_template_are_ignored(
    doctor_client: APIClient, consultation: Consultation
) -> None:
    response = _issue(doctor_client, consultation, {**APTITUDE, "leave_days": 5, "recipient": "X"})

    assert response.status_code == 201
    document = Document.objects.get()
    assert (document.leave_days, document.leave_start, document.recipient) == (None, None, "")


def test_d53_numbers_are_consecutive_per_kind(
    doctor_client: APIClient, consultation: Consultation
) -> None:
    numbers = [
        _issue(doctor_client, consultation, payload).json()["number"]
        for payload in (APTITUDE, LETTER, SICK_LEAVE, LETTER)
    ]

    year = _year()
    assert numbers == [
        f"CRT-{year}-00001",
        f"LET-{year}-00001",
        f"CRT-{year}-00002",
        f"LET-{year}-00002",
    ]


def test_ef57_issuing_a_certificate_is_audited_without_content(
    doctor_client: APIClient, doctor: User, consultation: Consultation
) -> None:
    document_id = _issue(doctor_client, consultation, LETTER).json()["id"]

    event = AuditEvent.objects.get(action="document.issue")
    assert event.actor == doctor
    assert event.resource_id == document_id
    assert event.details == {
        "kind": "referral_letter",
        "number": f"LET-{_year()}-00001",
        "consultation_id": str(consultation.pk),
    }


def test_ef43_document_belongs_to_the_consultation_and_its_patient(
    doctor_client: APIClient, consultation: Consultation
) -> None:
    _issue(doctor_client, consultation, APTITUDE)

    document = Document.objects.get()
    assert document.consultation == consultation
    assert document.patient_id == consultation.patient_id
    assert document.author_id == consultation.doctor_id
    listed = doctor_client.get(_url(consultation)).json()["results"]
    assert [row["id"] for row in listed] == [str(document.pk)]
    other = ConsultationFactory.create(doctor=consultation.doctor)
    assert doctor_client.get(_url(other)).json()["results"] == []


def test_ef43_only_the_consultation_doctor_issues_a_document(
    client_for: Callable[[User], APIClient], consultation: Consultation
) -> None:
    colleague = UserFactory.create(role=Role.MEDECIN)

    response = _issue(client_for(colleague), consultation, APTITUDE)

    assert response.status_code == 403
    assert not Document.objects.exists()


@pytest.mark.parametrize("role", NON_DOCTOR_ROLES)
def test_ef43_non_doctors_cannot_issue_list_or_print_documents(
    client_for: Callable[[User], APIClient],
    doctor_client: APIClient,
    consultation: Consultation,
    role: str,
) -> None:
    document_id = _issue(doctor_client, consultation, APTITUDE).json()["id"]
    api = client_for(UserFactory.create(role=role))

    assert _issue(api, consultation, LETTER).status_code == 403
    assert api.get(_url(consultation)).status_code == 403
    assert _print(api, document_id).status_code == 403
    assert not AuditEvent.objects.filter(action="document.print").exists()


def test_ef43_each_print_is_audited_without_content(
    client_for: Callable[[User], APIClient],
    doctor_client: APIClient,
    consultation: Consultation,
) -> None:
    document_id = _issue(doctor_client, consultation, SICK_LEAVE).json()["id"]
    colleague = UserFactory.create(role=Role.MEDECIN)

    assert _print(doctor_client, document_id).status_code == 200
    assert _print(client_for(colleague), document_id).status_code == 200  # any doctor (EF-43)

    events = AuditEvent.objects.filter(action="document.print").order_by("created_at")
    assert [event.actor_id for event in events] == [consultation.doctor_id, colleague.pk]
    for event in events:
        assert event.resource_id == document_id
        assert event.details == {"kind": "certificate_sick_leave", "number": f"CRT-{_year()}-00001"}


def test_ef43_unknown_document_or_attachment_is_not_printed(
    doctor_client: APIClient, patient: Patient
) -> None:
    attachment = AttachmentFactory.create(patient=patient)

    assert _print(doctor_client, attachment.pk).status_code == 404
    missing = "00000000-0000-4000-8000-000000000000"
    assert _print(doctor_client, missing).status_code == 404
    assert doctor_client.get(f"/api/consultations/{missing}/documents").status_code == 404
    assert not AuditEvent.objects.filter(action="document.print").exists()


def test_ef43_generated_document_has_no_unaudited_download_link(
    doctor_client: APIClient, consultation: Consultation
) -> None:
    document_id = _issue(doctor_client, consultation, APTITUDE).json()["id"]

    assert doctor_client.post(f"/api/documents/{document_id}/download-link").status_code == 404


def test_ef24_attachments_list_excludes_generated_documents(
    doctor_client: APIClient, consultation: Consultation
) -> None:
    attachment = AttachmentFactory.create(patient=consultation.patient)
    _issue(doctor_client, consultation, APTITUDE)

    listed = doctor_client.get(f"/api/patients/{consultation.patient_id}/attachments").json()
    assert [row["id"] for row in listed["results"]] == [str(attachment.pk)]


def test_ef42_archived_or_merged_patient_gets_no_new_document(
    doctor_client: APIClient, consultation: Consultation
) -> None:
    Patient.objects.filter(pk=consultation.patient_id).update(status=PatientStatus.ARCHIVED)

    response = _issue(doctor_client, consultation, APTITUDE)

    assert response.status_code == 400
    assert response.json()["code"] == "patient_archived"
    assert not Document.objects.exists()


# --- Immutability (RG-16) -------------------------------------------------------------------


def test_rg16_generated_document_cannot_be_archived(
    doctor_client: APIClient, consultation: Consultation
) -> None:
    document = _issue(doctor_client, consultation, APTITUDE).json()

    response = doctor_client.post(
        f"/api/documents/{document['id']}/archive", {"version": document["version"]}, format="json"
    )

    assert response.status_code == 400
    assert response.json()["code"] == "document_not_archivable"
    assert Document.objects.get().status == "active"


def test_rg16_issued_pdf_is_frozen_when_the_header_changes(
    doctor_client: APIClient, consultation: Consultation, clinic: ClinicSettings
) -> None:
    document_id = _issue(doctor_client, consultation, APTITUDE).json()["id"]
    ClinicSettings.objects.update(name="Nouveau nom du cabinet")

    text = pdf_text(_print(doctor_client, document_id).content)

    assert "Cabinet Al Amal" in text
    assert "Nouveau nom du cabinet" not in text


@pytest.mark.parametrize(
    "fields",
    [
        {"type": "attachment", "number": "CRT-2026-00001"},
        {"type": "certificate_aptitude", "number": "CRT-2026-00001"},  # no consultation
        {"type": "certificate_aptitude", "number": "ORD-2026-00001", "with_consultation": True},
        {"type": "certificate_sick_leave", "number": "CRT-2026-00001", "with_consultation": True},
        {"type": "attachment", "leave_days": 2, "leave_start": date(2026, 12, 4)},
        {"type": "unknown"},
    ],
)
def test_ef42_database_constraints_on_generated_documents(
    consultation: Consultation, fields: dict[str, Any]
) -> None:
    if fields.pop("with_consultation", False):
        fields["consultation"] = consultation
    with pytest.raises(IntegrityError), transaction.atomic():
        AttachmentFactory.create(patient=consultation.patient, **fields)


# --- Rendering (EF-41: header, signature, stamp) --------------------------------------------


def test_ef41_pdf_embeds_logo_signature_and_stamp_images(
    doctor_client: APIClient,
    consultation: Consultation,
    clinic: ClinicSettings,
    signed_doctor: User,
) -> None:
    document_id = _issue(doctor_client, consultation, APTITUDE).json()["id"]

    page = pdf_reader(_print(doctor_client, document_id).content).pages[0]

    assert len(page.images) == 3


def test_ef41_pdf_without_logo_signature_stamp_or_inpe_still_renders(
    doctor_client: APIClient, consultation: Consultation
) -> None:
    document_id = _issue(doctor_client, consultation, APTITUDE).json()["id"]

    content = _print(doctor_client, document_id).content

    assert "INPE : —" in pdf_text(content)
    assert len(pdf_reader(content).pages[0].images) == 0


def test_ef41_pdf_rendering_fetches_nothing_external() -> None:
    with pytest.raises(ValueError, match="disallowed protocol"):
        pdf.fetcher().fetch("http://169.254.169.254/latest")
    with pytest.raises(ValueError, match="disallowed protocol"):
        pdf.fetcher().fetch("file:///etc/passwd")

    content = pdf.render_pdf('<img src="http://example.test/x.png"><p>Texte seul</p>')

    assert "Texte seul" in pdf_text(content)
    assert len(pdf_reader(content).pages[0].images) == 0


def test_ef41_unsupported_image_type_is_not_embedded() -> None:
    assert pdf.data_uri(png(), "image/svg+xml") == ""
    assert pdf.data_uri(None, "image/png") == ""
    assert pdf.data_uri(png(), "image/png").startswith("data:image/png;base64,")


# --- Billing documents (EF-46 → EF-48), wired by T-40 ---------------------------------------


def test_ef46_invoice_pdf_shows_number_lines_and_totals_in_mad(
    patient: Patient, clinic: ClinicSettings
) -> None:
    content = pdf.invoice_pdf(
        {
            "number": "FAC-2026-00042",
            "issued_at": timezone.now(),
            "patient": patient,
            "status": "Partiellement payée",
            "lines": [
                {
                    "label": "Consultation",
                    "quantity": 1,
                    "unit_price": Decimal("250.00"),
                    "amount": Decimal("250.00"),
                },
                {
                    "label": "Électrocardiogramme",
                    "quantity": 2,
                    "unit_price": Decimal("625.00"),
                    "amount": Decimal("1250.00"),
                },
            ],
            "subtotal": Decimal("1500.00"),
            "discount": Decimal("100.00"),
            "total": Decimal("1400.00"),
            "paid": Decimal("400.00"),
            "remaining": Decimal("1000.00"),
        }
    )

    text = pdf_text(content)
    for expected in (
        "Cabinet Al Amal",
        "FACTURE",
        "FAC-2026-00042",
        "AMRANI Youssef",
        "Électrocardiogramme 2 625,00 MAD 1 250,00 MAD",
        "Sous-total 1 500,00 MAD",
        "Remise 100,00 MAD",
        "Total 1 400,00 MAD",
        "Reste à payer 1 000,00 MAD",
        "Partiellement payée",
    ):
        assert expected in text, expected


def test_ef48_receipt_pdf_shows_the_payment(patient: Patient, clinic: ClinicSettings) -> None:
    content = pdf.receipt_pdf(
        {
            "invoice_number": "FAC-2026-00042",
            "patient": patient,
            "paid_at": date(2026, 12, 4),
            "amount": Decimal("400.00"),
            "mode": "Chèque",
            "reference": "CHQ 0012345",
            "received_by": "Salma Idrissi",
            "remaining": Decimal("1000.00"),
        }
    )

    text = pdf_text(content)
    for expected in (
        "REÇU DE PAIEMENT",
        "FAC-2026-00042",
        "04/12/2026",
        "400,00 MAD",
        "Chèque",
        "CHQ 0012345",
        "Salma Idrissi",
        "Reste à payer 1 000,00 MAD",
    ):
        assert expected in text, expected
    assert pdf_reader(content).pages[0].mediabox.width == pytest.approx(419.53, abs=0.5)  # A5


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (Decimal("1250"), f"1{NBSP}250,00{NBSP}MAD"),
        (Decimal("0.5"), f"0,50{NBSP}MAD"),
        (Decimal("1234567.891"), f"1{NBSP}234{NBSP}567,89{NBSP}MAD"),
        (Decimal("-75.005"), f"-75,01{NBSP}MAD"),
        (None, ""),
    ],
)
def test_amounts_are_printed_in_mad(value: Any, expected: str) -> None:
    assert mad(value) == expected


def test_dates_are_printed_jjmmaaaa_in_casablanca() -> None:
    late_utc = datetime(2026, 6, 30, 23, 30, tzinfo=UTC)  # 1 July, 00:30 in Casablanca (UTC+1)

    assert jjmmaaaa(late_utc) == "01/07/2026"
    assert jjmmaaaa(date(2026, 3, 9)) == "09/03/2026"
    assert jjmmaaaa(None) == ""
