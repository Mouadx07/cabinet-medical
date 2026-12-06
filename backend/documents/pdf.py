"""PDF documents (M-07, M-08: EF-41, EF-42, EF-48, ENF-16), rendered by WeasyPrint from the
HTML templates in `documents/templates/documents/pdf/`.

Every PDF carries the clinic header (EF-62: name, address, phone, logo, mentions), its number
and its creation date; clinical documents add the doctor's name, INPE, signature and stamp
(D-09). Images are embedded as `data:` URIs and the URL fetcher accepts nothing else, so a
rendering never reaches the network or the file system (no SSRF). Generated synchronously,
≤ 2 s (ENF-16, D-30).

This module only renders: access control and the audit of each print (EF-43) live in the
services that call it.
"""

import base64
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any, NotRequired, TypedDict

from django.template.loader import render_to_string
from django.utils import timezone

from patients.models import Patient
from settings_app.models import IMAGE_TYPES, DoctorProfile
from settings_app.services import get_clinic

TEMPLATES = "documents/pdf"


def data_uri(content: bytes | memoryview | None, media_type: str) -> str:
    """An image as a `data:` URI, or "" when absent or not an accepted image type."""
    if not content or media_type not in IMAGE_TYPES:
        return ""
    return f"data:{media_type};base64,{base64.b64encode(bytes(content)).decode('ascii')}"


def fetcher() -> Any:
    """A WeasyPrint URL fetcher limited to `data:` URIs: nothing external is ever fetched."""
    from weasyprint.urls import URLFetcher  # imported on use: needs Pango (see README)

    return URLFetcher(allowed_protocols={"data"})


def render_pdf(html: str) -> bytes:
    from weasyprint import HTML

    pdf: bytes = HTML(string=html, url_fetcher=fetcher()).write_pdf()
    return pdf


def clinic_header() -> dict[str, str]:
    """The clinic header of every document (EF-62), read at rendering time."""
    clinic = get_clinic()
    return {
        "name": clinic.name,
        "address": clinic.address,
        "phone": clinic.phone,
        "mentions": clinic.document_mentions,
        "logo": data_uri(clinic.logo, clinic.logo_type),
    }


def doctor_block(doctor: Any) -> dict[str, str]:
    """Name, INPE, signature and stamp of the signing doctor (D-09). Missing parts stay empty."""
    profile = DoctorProfile.objects.filter(user_id=doctor.pk).first()
    return {
        "name": str(doctor.get_full_name() or doctor.email),
        "inpe": profile.inpe if profile else "",
        "signature": data_uri(profile.signature, profile.signature_type) if profile else "",
        "stamp": data_uri(profile.stamp, profile.stamp_type) if profile else "",
    }


def patient_block(patient: Patient, *, identity_only: bool = False) -> dict[str, Any]:
    """Name and file number; birth date and sex too, unless `identity_only` (D-10: the
    Responsable sees nothing more of a patient than name, first name and file number)."""
    block: dict[str, Any] = {
        "name": f"{patient.last_name.upper()} {patient.first_name}",
        "file_number": patient.file_number,
    }
    if not identity_only:
        block |= {"sex": patient.get_sex_display(), "birth_date": patient.birth_date}
    return block


def _render(template: str, context: dict[str, Any]) -> bytes:
    html = render_to_string(f"{TEMPLATES}/{template}", {"clinic": clinic_header(), **context})
    return render_pdf(html)


# --- Clinical documents (doctor only) ------------------------------------------------------


def prescription_pdf(prescription: Any) -> bytes:
    """A validated prescription, A5 (EF-41): number ORD-AAAA-NNNNN and validation date."""
    patient = prescription.consultation.patient
    return _render(
        "prescription.html",
        {
            "number": prescription.number,
            "created_at": prescription.validated_at,
            "patient": patient_block(patient),
            "doctor": doctor_block(prescription.doctor),
            "lines": list(prescription.lines.select_related("medication").order_by("position")),
        },
    )


def generated_document_pdf(document: Any, doctor: Any, created_at: datetime) -> bytes:
    """A certificate or a referral letter (EF-42), rendered once at issue."""
    leave_end: date | None = None
    if document.leave_start and document.leave_days:
        leave_end = document.leave_start + timedelta(days=document.leave_days - 1)
    return _render(
        f"{document.type}.html",
        {
            "number": document.number,
            "created_at": created_at,
            "patient": patient_block(document.patient),
            "doctor": doctor_block(doctor),
            "document": document,
            "leave_end": leave_end,
        },
    )


# --- Billing documents (EF-46 → EF-48), wired to their endpoints by T-40 -------------------


class InvoiceLinePrint(TypedDict):
    label: str
    quantity: int
    unit_price: Decimal
    amount: Decimal


class InvoicePrint(TypedDict):
    number: str
    issued_at: datetime
    patient: Patient
    status: str
    lines: list[InvoiceLinePrint]
    subtotal: Decimal
    discount: Decimal
    total: Decimal
    paid: Decimal
    remaining: Decimal
    credited: NotRequired[Decimal]  # Σ credit notes (EF-49)
    identity_only: NotRequired[bool]  # D-10: name and file number only


class ReceiptPrint(TypedDict):
    invoice_number: str
    patient: Patient
    paid_at: date
    amount: Decimal
    mode: str
    received_by: str
    remaining: Decimal
    reference: NotRequired[str]
    created_at: NotRequired[datetime]
    identity_only: NotRequired[bool]  # D-10: name and file number only


def invoice_pdf(invoice: InvoicePrint) -> bytes:
    """An issued invoice FAC-AAAA-NNNNN, amounts in MAD (EF-46, EF-47)."""
    context = {
        **invoice,
        "patient": patient_block(
            invoice["patient"], identity_only=invoice.get("identity_only", False)
        ),
        "created_at": invoice["issued_at"],
    }
    return _render("invoice.html", context)


def receipt_pdf(receipt: ReceiptPrint) -> bytes:
    """The receipt of one payment of an invoice (EF-48)."""
    context = {
        **receipt,
        "patient": patient_block(
            receipt["patient"], identity_only=receipt.get("identity_only", False)
        ),
        "created_at": receipt.get("created_at") or timezone.now(),
    }
    return _render("receipt.html", {"number": receipt["invoice_number"], **context})


class CareSheetActPrint(TypedDict):
    code: str
    label: str
    quantity: int
    amount: Decimal


class CareSheetPrint(TypedDict):
    invoice_number: str
    issued_at: datetime
    care_date: date
    patient: Patient
    organism: str
    registration_number: str
    is_ald: bool
    doctor_name: str  # empty without a consultation: completed by hand
    doctor_inpe: str
    acts: list[CareSheetActPrint]
    total: Decimal


def care_sheet_pdf(sheet: CareSheetPrint) -> bytes:
    """A care sheet pre-filled from the consultation and the invoice (EF-65, D-60).

    Administrative data only (D-11): no reason, diagnosis or other clinical field. The
    doctor's signature and stamp are never printed: the doctor signs the paper by hand.
    """
    patient = sheet["patient"]
    context = {
        **sheet,
        "number": sheet["invoice_number"],
        "created_at": timezone.now(),
        "patient": patient_block(patient),
        "cin": patient.cin or "",
    }
    return _render("care_sheet.html", context)


class CashModePrint(TypedDict):
    label: str
    count: int
    paid: Decimal
    refunded: Decimal
    net: Decimal


class CashClosingPrint(TypedDict):
    date: date
    modes: list[CashModePrint]
    payment_count: int
    total_paid: Decimal
    total_refunded: Decimal
    net: Decimal
    printed_by: str


def cash_closing_pdf(closing: CashClosingPrint) -> bytes:
    """The cash closing of one day: totals per payment mode, refunds and net (EF-51)."""
    return _render(
        "cash_closing.html",
        {
            **closing,
            "number": closing["date"].strftime("CAISSE-%Y-%m-%d"),
            "created_at": timezone.now(),
        },
    )
