"""T-40 — billing API (EF-38, EF-45 → EF-51, RG-20 → RG-26, RG-30, D-10, D-54, CA-02)."""

import io
from collections.abc import Callable
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from pypdf import PdfReader
from rest_framework.test import APIClient

from accounts.models import User
from audit.models import AuditAction, AuditEvent
from billing import services
from billing.models import Invoice, InvoiceStatus, Payment, Refund
from consultations.models import ConsultationStatus
from consultations.tests.factories import ConsultationFactory
from documents.templatetags.pdf_format import NBSP
from patients.models import Patient
from patients.serializers import PatientSerializer
from scheduling.models import AppointmentStatus
from scheduling.tests.factories import AppointmentFactory
from settings_app.models import Act
from settings_app.tests.factories import ActFactory, AppointmentTypeFactory

pytestmark = pytest.mark.django_db

D = Decimal
ClientFor = Callable[[User], APIClient]
MakeInvoice = Callable[..., Invoice]


def url(invoice: Invoice, action: str = "") -> str:
    base = f"/api/invoices/{invoice.pk}"
    return f"{base}/{action}" if action else base


def pdf_text(content: bytes) -> str:
    return " ".join(page.extract_text() for page in PdfReader(io.BytesIO(content)).pages)


# --- Create, update, issue -------------------------------------------------------------------


def test_ef46_secretary_creates_draft_and_client_totals_are_ignored(
    client_for: ClientFor, secretary: User, patient: Patient, consultation_act: Act, ecg: Act
) -> None:
    response = client_for(secretary).post(
        "/api/invoices",
        {
            "patient": str(patient.pk),
            "lines": [
                {"act": str(consultation_act.pk), "quantity": 1},
                {"act": str(ecg.pk), "quantity": 2},
            ],
            "discount_type": "percent",
            "discount_value": "10",
            "subtotal": "1.00",
            "total": "0.01",
            "status": "paid",
            "number": "FAC-2026-99999",
        },
    )
    assert response.status_code == 201, response.content
    body = response.json()
    assert (body["subtotal"], body["discount"], body["total"]) == ("500.00", "50.00", "450.00")
    assert (body["status"], body["status_label"], body["number"]) == (
        "draft",
        "Brouillon",
        None,
    )
    assert body["patient"] == {
        "id": str(patient.pk),
        "file_number": patient.file_number,
        "first_name": "Youssef",
        "last_name": "Amrani",
    }
    assert [line["unit_price"] for line in body["lines"]] == ["200.00", "150.00"]


def test_ef46_create_without_discount_defaults_to_zero(
    client_for: ClientFor, secretary: User, patient: Patient, consultation_act: Act
) -> None:
    response = client_for(secretary).post(
        "/api/invoices",
        {"patient": str(patient.pk), "lines": [{"act": str(consultation_act.pk)}]},
    )
    assert response.status_code == 201, response.content
    body = response.json()
    assert (body["discount_type"], body["discount_value"], body["total"]) == (
        "amount",
        "0.00",
        "200.00",
    )


def test_rg20_discount_over_subtotal_returns_400_with_field(
    client_for: ClientFor, secretary: User, patient: Patient, consultation_act: Act
) -> None:
    response = client_for(secretary).post(
        "/api/invoices",
        {
            "patient": str(patient.pk),
            "lines": [{"act": str(consultation_act.pk)}],
            "discount_value": "250",
        },
    )
    assert response.status_code == 400
    body = response.json()
    assert body["code"] == "discount_exceeds_subtotal"
    assert body["fields"]["discount_value"] == ["La remise ne peut pas dépasser le sous-total."]


def test_rg21_messages_cite_no_requirement_ids(
    client_for: ClientFor, secretary: User, make_invoice: MakeInvoice
) -> None:
    invoice = make_invoice(issued=True)
    response = client_for(secretary).patch(url(invoice), {"version": invoice.version})
    assert response.json()["message"] == (
        "Cette facture est émise : elle ne peut plus être modifiée."
    )


def test_ef46_validation_errors_use_the_standard_format(
    client_for: ClientFor, secretary: User, patient: Patient, consultation_act: Act
) -> None:
    response = client_for(secretary).post(
        "/api/invoices",
        {"patient": str(patient.pk), "lines": [{"act": str(consultation_act.pk), "quantity": 0}]},
    )
    assert response.status_code == 400
    assert response.json()["code"] == "validation_error"
    assert "lines" in response.json()["fields"]


def test_rg26_patch_with_stale_version_returns_409(
    client_for: ClientFor, secretary: User, make_invoice: MakeInvoice
) -> None:
    invoice = make_invoice()
    api = client_for(secretary)
    assert api.patch(url(invoice), {"version": 1, "discount_value": "5"}).status_code == 200
    response = api.patch(url(invoice), {"version": 1, "discount_value": "6"})
    assert response.status_code == 409
    assert response.json()["code"] == "stale_version"


def test_rg21_rg22_issue_numbers_and_freezes(
    client_for: ClientFor, secretary: User, make_invoice: MakeInvoice
) -> None:
    invoice = make_invoice()
    api = client_for(secretary)
    response = api.post(url(invoice, "issue"), {"version": invoice.version})
    assert response.status_code == 200, response.content
    body = response.json()
    assert body["number"].startswith(f"FAC-{timezone.localdate().year}-")
    assert body["status"] == "issued" and body["issued_at"]
    response = api.patch(url(invoice), {"version": body["version"], "discount_value": "1"})
    assert response.status_code == 409
    assert response.json()["code"] == "invoice_issued"


def test_rg27_archived_drafts_hidden_from_list_unless_asked(
    client_for: ClientFor, secretary: User, make_invoice: MakeInvoice
) -> None:
    kept, archived = make_invoice(), make_invoice()
    api = client_for(secretary)
    assert api.post(url(archived, "archive"), {"version": 1}).status_code == 200
    ids = [row["id"] for row in api.get("/api/invoices").json()["results"]]
    assert ids == [str(kept.pk)]
    ids = [row["id"] for row in api.get("/api/invoices?archived=true").json()["results"]]
    assert ids == [str(archived.pk)]


def test_ef50_invoice_list_filters_by_patient_and_status(
    client_for: ClientFor, secretary: User, make_invoice: MakeInvoice, patient: Patient
) -> None:
    from patients.tests.factories import PatientFactory

    issued = make_invoice(issued=True)
    make_invoice()
    make_invoice(patient=PatientFactory.create(), issued=True)
    api = client_for(secretary)
    rows = api.get(f"/api/invoices?patient={patient.pk}&status=issued").json()["results"]
    assert [row["id"] for row in rows] == [str(issued.pk)]
    rows = api.get(f"/api/invoices?patient={patient.pk}").json()["results"]
    assert len(rows) == 2


def test_ef46_summary_counts_and_sums_per_status(
    client_for: ClientFor, secretary: User, make_invoice: MakeInvoice, ecg: Act
) -> None:
    make_invoice()  # draft 200.00
    make_invoice(lines=[(ecg, 1)], issued=True)  # issued 150.00
    paid_part = make_invoice(issued=True)  # 200.00, 50.00 paid
    services.record_payment(
        secretary, paid_part, amount=D("50"), mode="cash", paid_on=timezone.localdate()
    )
    make_invoice(issued=True)  # issued 200.00
    response = client_for(secretary).get("/api/invoices/summary")
    assert response.status_code == 200, response.content
    assert response.json() == [
        {
            "status": "draft",
            "status_label": "Brouillon",
            "count": 1,
            "total": "200.00",
            "remaining": "200.00",
        },
        {
            "status": "issued",
            "status_label": "Émise",
            "count": 2,
            "total": "350.00",
            "remaining": "350.00",
        },
        {
            "status": "partially_paid",
            "status_label": "Partiellement payée",
            "count": 1,
            "total": "200.00",
            "remaining": "150.00",
        },
    ]


def test_ef46_summary_honours_filters_and_hides_archived_drafts(
    client_for: ClientFor, secretary: User, make_invoice: MakeInvoice, patient: Patient
) -> None:
    from patients.tests.factories import PatientFactory

    make_invoice(issued=True)
    make_invoice(patient=PatientFactory.create(), issued=True)
    archived = make_invoice()
    api = client_for(secretary)
    assert api.post(url(archived, "archive"), {"version": 1}).status_code == 200
    rows = api.get(f"/api/invoices/summary?patient={patient.pk}").json()
    assert [(row["status"], row["count"], row["total"]) for row in rows] == [
        ("issued", 1, "200.00")
    ]
    rows = api.get("/api/invoices/summary?archived=true").json()
    assert [(row["status"], row["count"]) for row in rows] == [("draft", 1)]
    assert api.get("/api/invoices/summary?status=paid").json() == []


# --- Payments, credit notes ------------------------------------------------------------------


def test_ef48_payments_then_paid_status(
    client_for: ClientFor, secretary: User, make_invoice: MakeInvoice
) -> None:
    invoice = make_invoice(issued=True)
    api = client_for(secretary)
    response = api.post(url(invoice, "payments"), {"amount": "120", "mode": "card"})
    assert response.status_code == 201, response.content
    assert response.json()["status"] == "partially_paid"
    response = api.post(
        url(invoice, "payments"), {"amount": "80", "mode": "cheque", "reference": "CHQ 778"}
    )
    body = response.json()
    assert (body["status"], body["remaining"]) == ("paid", "0.00")
    assert [p["mode"] for p in body["payments"]] == ["card", "cheque"]
    assert body["payments"][0]["received_by_name"] == "Hind Alaoui"
    assert body["payments"][0]["paid_on"] == timezone.localdate().isoformat()


def test_rg23_overpayment_returns_400_with_amount_field(
    client_for: ClientFor, secretary: User, make_invoice: MakeInvoice
) -> None:
    invoice = make_invoice(issued=True)
    response = client_for(secretary).post(
        url(invoice, "payments"), {"amount": "200.01", "mode": "cash"}
    )
    assert response.status_code == 400
    assert response.json()["code"] == "overpayment"
    assert response.json()["fields"]["amount"] == [
        f"Le montant dépasse le reste à payer (200,00{NBSP}MAD)."
    ]


def test_rg25_credit_note_with_refund_via_api(
    client_for: ClientFor,
    secretary: User,
    manager: User,
    doctor: User,
    make_invoice: MakeInvoice,
) -> None:
    invoice = make_invoice(issued=True)
    client_for(secretary).post(url(invoice, "payments"), {"amount": "200", "mode": "cash"})
    api = client_for(manager)
    response = api.post(url(invoice, "credit-notes"), {"amount": "200", "reason": "Annulation"})
    assert response.status_code == 400
    assert response.json()["code"] == "refund_mode_required"
    response = api.post(
        url(invoice, "credit-notes"),
        {"amount": "200", "reason": "Annulation", "refund_mode": "cash"},
    )
    assert response.status_code == 201, response.content
    body = response.json()
    assert body["status"] == "cancelled" and body["status_label"] == "Annulée"
    note = body["credit_notes"][0]
    assert note["number"].startswith("AV-")
    assert note["refund"]["amount"] == "200.00" and note["refund"]["mode"] == "cash"
    # The doctor may issue a credit note too (§3.2), the secretary may not.
    other = make_invoice(issued=True)
    assert (
        client_for(doctor)
        .post(url(other, "credit-notes"), {"amount": "10", "reason": "Erreur"})
        .status_code
        == 201
    )
    assert (
        client_for(secretary)
        .post(url(other, "credit-notes"), {"amount": "10", "reason": "Erreur"})
        .status_code
        == 403
    )


def test_ca02_responsable_reads_but_cannot_bill(
    client_for: ClientFor, manager: User, patient: Patient, make_invoice: MakeInvoice
) -> None:
    invoice = make_invoice(issued=True)
    api = client_for(manager)
    assert api.get(url(invoice)).status_code == 200
    assert api.post("/api/invoices", {"patient": str(patient.pk)}).status_code == 403
    assert api.post(url(invoice, "payments"), {"amount": "1", "mode": "cash"}).status_code == 403
    assert api.get("/api/billing/acts").status_code == 403


def test_d10_responsable_sees_only_name_and_file_number_of_the_patient(
    client_for: ClientFor, manager: User, make_invoice: MakeInvoice
) -> None:
    make_invoice(issued=True)
    row = client_for(manager).get("/api/invoices").json()["results"][0]
    assert set(row["patient"]) == {"id", "file_number", "first_name", "last_name"}


# --- EF-38 endpoint ------------------------------------------------------------------------------


def test_ef38_finalize_and_invoice_endpoint(
    client_for: ClientFor, doctor: User, patient: Patient, consultation_act: Act
) -> None:
    kind = AppointmentTypeFactory.create(default_act=consultation_act)
    appointment = AppointmentFactory.create(
        doctor=doctor, patient=patient, type=kind, status=AppointmentStatus.IN_CONSULTATION
    )
    consultation = ConsultationFactory.create(
        doctor=doctor, patient=patient, appointment=appointment
    )
    response = client_for(doctor).post(
        f"/api/consultations/{consultation.pk}/finalize-and-invoice", {"version": 1}
    )
    assert response.status_code == 201, response.content
    body = response.json()
    assert (body["status"], body["consultation"], body["total"]) == (
        "draft",
        str(consultation.pk),
        "200.00",
    )
    consultation.refresh_from_db()
    assert consultation.status == ConsultationStatus.FINALIZED


def test_ef38_non_author_doctor_and_secretary_refused(
    client_for: ClientFor, doctor: User, secretary: User, patient: Patient
) -> None:
    from accounts.models import Role
    from accounts.tests.factories import UserFactory

    consultation = ConsultationFactory.create(doctor=doctor, patient=patient)
    path = f"/api/consultations/{consultation.pk}/finalize-and-invoice"
    colleague = UserFactory.create(role=Role.MEDECIN)
    assert client_for(colleague).post(path, {"version": 1}).status_code == 403
    assert client_for(secretary).post(path, {"version": 1}).status_code == 403
    consultation.refresh_from_db()
    assert consultation.status == ConsultationStatus.DRAFT
    assert not Invoice.objects.exists()


# --- PDFs (EF-46, EF-48, EF-51) ----------------------------------------------------------------


def test_ef46_invoice_pdf_issued_only_and_audited(
    client_for: ClientFor, manager: User, make_invoice: MakeInvoice
) -> None:
    api = client_for(manager)
    draft = make_invoice()
    response = api.get(url(draft, "pdf"))
    assert response.status_code == 409
    assert response.json()["code"] == "invoice_not_issued"
    invoice = make_invoice(issued=True)
    services.issue_credit_note(manager, invoice, amount=D("50"), reason="Remise")
    response = api.get(url(invoice, "pdf"))
    assert response.status_code == 200
    assert response["Content-Type"] == "application/pdf"
    text = pdf_text(response.content)
    for expected in (str(invoice.number), "Consultation", "Avoirs", "50,00", "150,00"):
        assert expected in text
    event = AuditEvent.objects.get(action=AuditAction.DOCUMENT_PRINT)
    assert event.details == {"kind": "invoice", "number": invoice.number}


def test_ef48_receipt_pdf_audited(
    client_for: ClientFor, secretary: User, make_invoice: MakeInvoice
) -> None:
    invoice = make_invoice(issued=True)
    services.record_payment(
        secretary, invoice, amount=D("120"), mode="card", paid_on=timezone.localdate()
    )
    payment = Payment.objects.get()
    services.record_payment(
        secretary, invoice, amount=D("30"), mode="cash", paid_on=timezone.localdate()
    )
    response = client_for(secretary).get(f"/api/payments/{payment.pk}/receipt")
    assert response.status_code == 200
    text = pdf_text(response.content)
    for expected in (str(invoice.number), "120,00", "Carte", "Hind Alaoui"):
        assert expected in text
    assert "80,00" in text  # remaining right after this payment, not after the later one
    event = AuditEvent.objects.get(action=AuditAction.DOCUMENT_PRINT)
    assert event.details == {"kind": "receipt", "invoice_number": invoice.number}


def test_d10_responsable_pdfs_show_only_name_and_file_number(
    client_for: ClientFor, manager: User, secretary: User, make_invoice: MakeInvoice
) -> None:
    invoice = make_invoice(issued=True)
    services.record_payment(
        secretary, invoice, amount=D("50"), mode="cash", paid_on=timezone.localdate()
    )
    payment = Payment.objects.get()
    born = invoice.patient.birth_date.strftime("%d/%m/%Y")
    for path in (url(invoice, "pdf"), f"/api/payments/{payment.pk}/receipt"):
        as_manager = pdf_text(client_for(manager).get(path).content)
        assert "AMRANI Youssef" in as_manager and invoice.patient.file_number in as_manager
        assert born not in as_manager and "Date de naissance" not in as_manager
        # The secretary, who manages the patient file, still gets the full block.
        assert born in pdf_text(client_for(secretary).get(path).content)


# --- EF-50 balance, EF-51 cash closing ---------------------------------------------------------


def test_ef50_patient_balance_endpoint(
    client_for: ClientFor, secretary: User, patient: Patient, make_invoice: MakeInvoice
) -> None:
    invoice = make_invoice(issued=True)
    services.record_payment(
        secretary, invoice, amount=D("50"), mode="cash", paid_on=timezone.localdate()
    )
    body = client_for(secretary).get(f"/api/billing/patients/{patient.pk}").json()
    assert (body["balance_due"], body["invoice_count"], body["total_paid"]) == (
        "150.00",
        1,
        "50.00",
    )


def test_ef51_cash_closing_totals_per_mode(
    client_for: ClientFor, secretary: User, manager: User, make_invoice: MakeInvoice
) -> None:
    today = timezone.localdate()
    first, second = make_invoice(issued=True), make_invoice(issued=True)
    services.record_payment(secretary, first, amount=D("200"), mode="cash", paid_on=today)
    services.record_payment(secretary, second, amount=D("50"), mode="card", paid_on=today)
    services.record_payment(secretary, second, amount=D("25"), mode="card", paid_on=today)
    services.record_payment(
        secretary, second, amount=D("10"), mode="cash", paid_on=today - timedelta(days=1)
    )
    services.issue_credit_note(manager, first, amount=D("40"), reason="Erreur", refund_mode="cash")
    body = client_for(manager).get(f"/api/billing/cash-closing?date={today}").json()
    modes = {row["mode"]: row for row in body["modes"]}
    assert (modes["cash"]["paid"], modes["cash"]["refunded"], modes["cash"]["net"]) == (
        "200.00",
        "40.00",
        "160.00",
    )
    assert (modes["card"]["count"], modes["card"]["paid"]) == (2, "75.00")
    assert modes["transfer"]["paid"] == "0.00"
    assert (body["total_paid"], body["total_refunded"], body["net"], body["payment_count"]) == (
        "275.00",
        "40.00",
        "235.00",
        3,
    )


def test_ef51_cash_closing_uses_the_casablanca_day(
    client_for: ClientFor, secretary: User, make_invoice: MakeInvoice
) -> None:
    # 3 June 2026, 00:30 in Casablanca (UTC+1) is still 2 June in UTC: a payment recorded then
    # (date left to the server) belongs to the Casablanca day, 3 June.
    zone = timezone.get_current_timezone()
    day = date(2026, 6, 3)
    early = timezone.make_aware(datetime.combine(day, time(0, 30)), zone)
    assert early.astimezone(UTC).date() == date(2026, 6, 2)
    invoice = make_invoice(issued=True)
    api = client_for(secretary)
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(timezone, "now", lambda: early)
        response = api.post(url(invoice, "payments"), {"amount": "60", "mode": "cash"})
    assert response.status_code == 201, response.content
    assert Payment.objects.get().paid_on == day
    assert api.get(f"/api/billing/cash-closing?date={day}").json()["total_paid"] == "60.00"
    assert api.get("/api/billing/cash-closing?date=2026-06-02").json()["total_paid"] == "0.00"


def test_ef51_cash_closing_pdf_audited(client_for: ClientFor, secretary: User) -> None:
    today = timezone.localdate()
    response = client_for(secretary).get(f"/api/billing/cash-closing/pdf?date={today}")
    assert response.status_code == 200
    text = pdf_text(response.content)
    assert "CLÔTURE DE CAISSE" in text and "Espèces" in text and "Virement" in text
    event = AuditEvent.objects.get(action=AuditAction.DOCUMENT_PRINT)
    assert (event.resource_type, event.details["kind"]) == ("cash_closing", "cash_closing")


def test_ef51_invalid_date_returns_400(client_for: ClientFor, secretary: User) -> None:
    response = client_for(secretary).get("/api/billing/cash-closing?date=31-12-2026")
    assert response.status_code == 400
    assert "date" in response.json()["fields"]


# --- EF-45 acts, patients « Solde dû » (D-46) --------------------------------------------------


def test_ef45_billing_acts_lists_active_acts_only(
    client_for: ClientFor, secretary: User, consultation_act: Act
) -> None:
    ActFactory.create(code="ZZZ", is_active=False)
    rows = client_for(secretary).get("/api/billing/acts").json()["results"]
    assert [row["code"] for row in rows] == ["C"]
    assert rows[0]["price"] == "200.00"


def test_d46_patient_list_and_detail_show_balance_due(
    client_for: ClientFor, secretary: User, patient: Patient, make_invoice: MakeInvoice
) -> None:
    make_invoice(issued=True)
    make_invoice()  # a draft is not due
    api = client_for(secretary)
    rows = api.get("/api/patients").json()["results"]
    assert {row["id"]: row["balance_due"] for row in rows}[str(patient.pk)] == "200.00"
    assert api.get(f"/api/patients/{patient.pk}").json()["balance_due"] == "200.00"
    assert api.get(f"/api/patients/{patient.pk}/counts").json()["invoices"] == 2
    archived = make_invoice()
    services.archive_draft(secretary, archived, archived.version)
    # An archived draft is hidden from the list the smart button opens (D-54): not counted.
    assert api.get(f"/api/patients/{patient.pk}/counts").json()["invoices"] == 2


def test_rg30_balance_due_absent_for_roles_without_billing_view(
    patient: Patient, admin: User
) -> None:
    class Request:
        user = admin

    data = PatientSerializer(patient, context={"request": Request()}).data
    assert "balance_due" not in data


def test_ef16_merge_moves_invoices_to_the_kept_file(
    client_for: ClientFor, secretary: User, patient: Patient, make_invoice: MakeInvoice
) -> None:
    from patients.tests.factories import PatientFactory

    kept = PatientFactory.create()
    invoice = make_invoice(issued=True)
    response = client_for(secretary).post(
        f"/api/patients/{kept.pk}/merge",
        {"source_id": str(patient.pk), "source_version": 1, "version": 1, "confirm": True},
    )
    assert response.status_code == 200, response.content
    invoice.refresh_from_db()
    assert invoice.patient_id == kept.pk


def test_rg25_refund_rows_stay_consistent_with_invoice(
    make_invoice: MakeInvoice, secretary: User, manager: User
) -> None:
    invoice = make_invoice(issued=True)
    services.record_payment(
        secretary, invoice, amount=D("200"), mode="cash", paid_on=timezone.localdate()
    )
    services.issue_credit_note(manager, invoice, amount=D("50"), reason="X", refund_mode="cash")
    invoice.refresh_from_db()
    refunds = sum((refund.amount for refund in Refund.objects.all()), D("0"))
    payments = sum((payment.amount for payment in Payment.objects.all()), D("0"))
    assert invoice.paid == payments - refunds
    assert invoice.status == InvoiceStatus.PAID
