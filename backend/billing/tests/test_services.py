"""T-40 — billing rules (EF-38, EF-46 → EF-49, RG-20 → RG-27, CA-10, D-54)."""

from collections.abc import Callable
from datetime import timedelta
from decimal import Decimal
from typing import Any

import pytest
from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from audit.models import AuditAction, AuditEvent
from billing import services
from billing.models import CreditNote, Invoice, InvoiceStatus, Refund
from common.errors import BusinessRuleError, ConflictError
from common.locking import StaleVersionError
from consultations.models import Consultation, ConsultationStatus
from consultations.tests.factories import ConsultationFactory
from patients.models import Patient
from scheduling.models import AppointmentStatus
from scheduling.tests.factories import AppointmentFactory
from settings_app.models import Act
from settings_app.tests.factories import ActFactory, AppointmentTypeFactory

pytestmark = pytest.mark.django_db

D = Decimal
MakeInvoice = Callable[..., Invoice]


def pay(user: User, invoice: Invoice, amount: str, mode: str = "cash", **extra: Any) -> Invoice:
    services.record_payment(
        user,
        invoice,
        amount=D(amount),
        mode=mode,
        paid_on=extra.pop("paid_on", timezone.localdate()),
        **extra,
    )
    invoice.refresh_from_db()
    return invoice


def credit(user: User, invoice: Invoice, amount: str, **extra: Any) -> Invoice:
    services.issue_credit_note(
        user, invoice, amount=D(amount), reason=extra.pop("reason", "Erreur de tarif"), **extra
    )
    invoice.refresh_from_db()
    return invoice


def assert_code(error: pytest.ExceptionInfo[BusinessRuleError], code: str) -> None:
    assert error.value.get_codes() == code


# --- RG-20 totals -----------------------------------------------------------------------------


def test_rg20_totals_with_amount_discount(
    make_invoice: MakeInvoice, consultation_act: Act, ecg: Act
) -> None:
    invoice = make_invoice(
        lines=[(consultation_act, 2), (ecg, 1)], discount_type="amount", discount_value="50"
    )
    assert (invoice.subtotal, invoice.discount, invoice.total) == (D("550"), D("50"), D("500"))
    assert [line.amount for line in invoice.lines.all()] == [D("400.00"), D("150.00")]


def test_rg20_totals_with_percent_discount_rounded_half_up(
    make_invoice: MakeInvoice, ecg: Act
) -> None:
    act = ActFactory.create(price=D("33.35"))
    invoice = make_invoice(lines=[(act, 1)], discount_type="percent", discount_value="10")
    # 10 % of 33.35 = 3.335 → 3.34 (half up), total 30.01
    assert (invoice.discount, invoice.total) == (D("3.34"), D("30.01"))


def test_rg20_discount_over_subtotal_rejected(make_invoice: MakeInvoice) -> None:
    with pytest.raises(BusinessRuleError) as error:
        make_invoice(discount_type="amount", discount_value="200.01")
    assert_code(error, "discount_exceeds_subtotal")
    assert "discount_value" in error.value.fields
    assert not Invoice.objects.exists()  # nothing half-created


def test_rg20_percent_discount_over_100_rejected(make_invoice: MakeInvoice) -> None:
    with pytest.raises(BusinessRuleError) as error:
        make_invoice(discount_type="percent", discount_value="100.01")
    assert_code(error, "discount_exceeds_subtotal")


def test_rg20_negative_discount_rejected_with_its_own_message() -> None:
    with pytest.raises(BusinessRuleError) as error:
        services.compute_discount(D("100"), "amount", D("-1"))
    assert_code(error, "invalid_discount")
    assert error.value.fields == {"discount_value": ["La remise ne peut pas être négative."]}


def test_rg20_full_discount_gives_zero_total(make_invoice: MakeInvoice) -> None:
    invoice = make_invoice(discount_type="percent", discount_value="100")
    assert invoice.total == D("0.00")


def test_rg20_lines_copy_label_and_price_from_the_catalog(
    make_invoice: MakeInvoice, consultation_act: Act
) -> None:
    invoice = make_invoice(lines=[(consultation_act, 3)])
    line = invoice.lines.get()
    assert (line.label, line.unit_price, line.amount) == ("Consultation", D("200"), D("600"))
    # A later price change does not touch the existing line.
    Act.objects.filter(pk=consultation_act.pk).update(price=D("250"))
    line.refresh_from_db()
    assert line.unit_price == D("200")


def test_ef45_inactive_act_cannot_be_billed(make_invoice: MakeInvoice) -> None:
    inactive = ActFactory.create(is_active=False)
    with pytest.raises(BusinessRuleError) as error:
        make_invoice(lines=[(inactive, 1)])
    assert_code(error, "act_inactive")


def test_rg20_database_refuses_an_inconsistent_total(make_invoice: MakeInvoice) -> None:
    invoice = make_invoice()
    with pytest.raises(IntegrityError), transaction.atomic():
        Invoice.objects.filter(pk=invoice.pk).update(total=D("1.00"))


# --- Drafts, RG-21, RG-26, RG-27 -------------------------------------------------------------


def test_rg26_update_draft_with_stale_version_refused(
    make_invoice: MakeInvoice, secretary: User, ecg: Act
) -> None:
    invoice = make_invoice()
    services.update_draft(secretary, invoice, invoice.version, discount_value=D("10"))
    with pytest.raises(StaleVersionError):
        services.update_draft(secretary, invoice, 1, lines=[{"act": ecg, "quantity": 1}])


def test_ef46_update_draft_replaces_lines_and_recomputes(
    make_invoice: MakeInvoice, secretary: User, ecg: Act
) -> None:
    invoice = make_invoice(discount_value="20")
    updated = services.update_draft(
        secretary, invoice, invoice.version, lines=[{"act": ecg, "quantity": 2}]
    )
    assert [line.label for line in updated.lines.all()] == ["Électrocardiogramme"]
    assert (updated.subtotal, updated.discount, updated.total) == (D("300"), D("20"), D("280"))


def test_rg21_issued_invoice_is_immutable(make_invoice: MakeInvoice, secretary: User) -> None:
    invoice = make_invoice(issued=True)
    with pytest.raises(ConflictError) as error:
        services.update_draft(secretary, invoice, invoice.version, discount_value=D("5"))
    assert_code(error, "invoice_issued")


def test_rg21_issued_invoice_cannot_be_archived(make_invoice: MakeInvoice, secretary: User) -> None:
    invoice = make_invoice(issued=True)
    with pytest.raises(ConflictError) as error:
        services.archive_draft(secretary, invoice, invoice.version)
    assert_code(error, "invoice_issued")


def test_rg27_archive_draft_keeps_it_and_frees_the_consultation(
    make_invoice: MakeInvoice, secretary: User, doctor: User, patient: Patient
) -> None:
    consultation = ConsultationFactory.create(
        doctor=doctor, patient=patient, status=ConsultationStatus.FINALIZED
    )
    draft = make_invoice(consultation=consultation)
    with pytest.raises(ConflictError) as error:
        make_invoice(consultation=consultation)
    assert_code(error, "consultation_already_invoiced")
    archived = services.archive_draft(secretary, draft, draft.version)
    assert archived.is_archived and Invoice.objects.filter(pk=draft.pk).exists()
    assert make_invoice(consultation=consultation).consultation == consultation
    with pytest.raises(ConflictError) as error:
        services.issue(secretary, archived, archived.version)
    assert_code(error, "invoice_archived")


def test_ef46_consultation_of_another_patient_rejected(
    make_invoice: MakeInvoice, doctor: User
) -> None:
    other = ConsultationFactory.create(doctor=doctor)
    with pytest.raises(BusinessRuleError) as error:
        make_invoice(consultation=other)
    assert_code(error, "consultation_other_patient")


# --- RG-22 numbering --------------------------------------------------------------------------


def test_ef47_rg22_draft_has_no_number(make_invoice: MakeInvoice) -> None:
    invoice = make_invoice()
    assert invoice.number is None and invoice.status == InvoiceStatus.DRAFT


def test_ef47_rg22_issue_numbers_consecutively(make_invoice: MakeInvoice) -> None:
    year = timezone.localdate().year
    numbers = [str(make_invoice(issued=True).number) for _ in range(3)]
    first = int(numbers[0][-5:])
    assert numbers == [f"FAC-{year}-{first + n:05d}" for n in range(3)]


def test_ef47_rg22_numbers_restart_each_year() -> None:
    assert services.next_invoice_number(2031) == "FAC-2031-00001"
    assert services.next_invoice_number(2031) == "FAC-2031-00002"
    assert services.next_invoice_number(2032) == "FAC-2032-00001"
    assert services.next_credit_note_number(2032) == "AV-2032-00001"  # its own sequence


def test_ef47_rg22_failed_issue_gives_its_number_back(
    make_invoice: MakeInvoice, secretary: User
) -> None:
    first = make_invoice(issued=True)
    empty = make_invoice(lines=[])
    with pytest.raises(BusinessRuleError) as error:
        services.issue(secretary, empty, empty.version)
    assert_code(error, "invoice_empty")
    second = make_invoice(issued=True)
    assert int(str(second.number)[-5:]) == int(str(first.number)[-5:]) + 1


# --- RG-23 payments and RG-24 status ---------------------------------------------------------


def test_rg24_status_issued_then_partially_paid_then_paid(
    make_invoice: MakeInvoice, secretary: User
) -> None:
    invoice = make_invoice(issued=True)
    assert invoice.status == InvoiceStatus.ISSUED
    invoice = pay(secretary, invoice, "50", "card")
    assert (invoice.status, invoice.paid, invoice.remaining) == (
        InvoiceStatus.PARTIALLY_PAID,
        D("50"),
        D("150"),
    )
    invoice = pay(secretary, invoice, "150", "cheque", reference="CHQ 12345")
    assert (invoice.status, invoice.remaining) == (InvoiceStatus.PAID, D("0"))


def test_rg23_overpayment_rejected(make_invoice: MakeInvoice, secretary: User) -> None:
    invoice = pay(secretary, make_invoice(issued=True), "150")
    with pytest.raises(BusinessRuleError) as error:
        pay(secretary, invoice, "50.01")
    assert_code(error, "overpayment")
    assert "amount" in error.value.fields


@pytest.mark.parametrize("amount", ["0", "-10"])
def test_rg23_zero_or_negative_payment_rejected(
    make_invoice: MakeInvoice, secretary: User, amount: str
) -> None:
    with pytest.raises(BusinessRuleError) as error:
        pay(secretary, make_invoice(issued=True), amount)
    assert_code(error, "invalid_amount")


def test_rg23_future_payment_rejected_today_and_past_accepted(
    make_invoice: MakeInvoice, secretary: User
) -> None:
    invoice = make_invoice(issued=True)
    tomorrow = timezone.localdate() + timedelta(days=1)
    with pytest.raises(BusinessRuleError) as error:
        pay(secretary, invoice, "10", paid_on=tomorrow)
    assert_code(error, "future_date")
    pay(secretary, invoice, "10", paid_on=timezone.localdate() - timedelta(days=3))
    pay(secretary, invoice, "10")


def test_rg23_payment_on_draft_rejected(make_invoice: MakeInvoice, secretary: User) -> None:
    with pytest.raises(ConflictError) as error:
        pay(secretary, make_invoice(), "10")
    assert_code(error, "invoice_not_issued")


def test_rg23_payment_on_cancelled_invoice_rejected(
    make_invoice: MakeInvoice, secretary: User, manager: User
) -> None:
    invoice = credit(manager, make_invoice(issued=True), "200")
    assert invoice.status == InvoiceStatus.CANCELLED
    with pytest.raises(ConflictError) as error:
        pay(secretary, invoice, "10")
    assert_code(error, "invoice_cancelled")


def test_rg23_remaining_accounts_for_credit_notes(
    make_invoice: MakeInvoice, secretary: User, manager: User
) -> None:
    invoice = credit(manager, make_invoice(issued=True), "80")
    assert (invoice.credited, invoice.remaining) == (D("80"), D("120"))
    with pytest.raises(BusinessRuleError):
        pay(secretary, invoice, "120.01")
    invoice = pay(secretary, invoice, "120")
    assert invoice.status == InvoiceStatus.PAID


def test_rg24_zero_total_invoice_issued_is_paid_not_cancelled(
    make_invoice: MakeInvoice, manager: User
) -> None:
    invoice = make_invoice(discount_type="percent", discount_value="100", issued=True)
    assert (invoice.total, invoice.status) == (D("0"), InvoiceStatus.PAID)
    with pytest.raises(BusinessRuleError) as error:
        credit(manager, invoice, "0.01")
    assert_code(error, "credit_note_exceeds_total")


# --- RG-25 credit notes and refunds ---------------------------------------------------------


def test_rg25_credit_note_numbered_and_partial(make_invoice: MakeInvoice, manager: User) -> None:
    invoice = credit(manager, make_invoice(issued=True), "50", reason="  Remise oubliée  ")
    note = invoice.credit_notes.get()
    assert note.number.startswith(f"AV-{timezone.localdate().year}-")
    assert note.reason == "Remise oubliée"
    assert (invoice.credited, invoice.net_total, invoice.status) == (
        D("50"),
        D("150"),
        InvoiceStatus.ISSUED,
    )


def test_rg25_credit_note_over_remaining_credit_rejected(
    make_invoice: MakeInvoice, manager: User
) -> None:
    invoice = credit(manager, make_invoice(issued=True), "150")
    with pytest.raises(BusinessRuleError) as error:
        credit(manager, invoice, "50.01")
    assert_code(error, "credit_note_exceeds_total")
    assert credit(manager, invoice, "50").status == InvoiceStatus.CANCELLED


@pytest.mark.parametrize("reason", ["", "   "])
def test_rg25_reason_required(make_invoice: MakeInvoice, manager: User, reason: str) -> None:
    with pytest.raises(BusinessRuleError) as error:
        credit(manager, make_invoice(issued=True), "10", reason=reason)
    assert_code(error, "reason_required")


def test_rg25_credit_note_on_draft_or_cancelled_rejected(
    make_invoice: MakeInvoice, manager: User
) -> None:
    with pytest.raises(ConflictError) as error:
        credit(manager, make_invoice(), "10")
    assert_code(error, "invoice_not_issued")
    cancelled = credit(manager, make_invoice(issued=True), "200")
    with pytest.raises(ConflictError) as error:
        credit(manager, cancelled, "10")
    assert_code(error, "invoice_cancelled")


def test_rg25_refund_mode_required_when_overpaid(
    make_invoice: MakeInvoice, secretary: User, manager: User
) -> None:
    invoice = pay(secretary, make_invoice(issued=True), "200")
    with pytest.raises(BusinessRuleError) as error:
        credit(manager, invoice, "80")
    assert_code(error, "refund_mode_required")
    assert "refund_mode" in error.value.fields
    assert not CreditNote.objects.exists()


def test_rg25_refund_recorded_when_paid_exceeds_new_total(
    make_invoice: MakeInvoice, secretary: User, manager: User
) -> None:
    invoice = pay(secretary, make_invoice(issued=True), "150")
    # New net total 120 < 150 paid → refund 30.
    invoice = credit(manager, invoice, "80", refund_mode="cash")
    refund = Refund.objects.get()
    assert (refund.amount, refund.mode, refund.refunded_by) == (D("30"), "cash", manager)
    assert (invoice.paid, invoice.remaining, invoice.status) == (
        D("120"),
        D("0"),
        InvoiceStatus.PAID,
    )


def test_rg25_no_refund_when_paid_stays_below_new_total(
    make_invoice: MakeInvoice, secretary: User, manager: User
) -> None:
    invoice = pay(secretary, make_invoice(issued=True), "50")
    invoice = credit(manager, invoice, "100")  # net 100 ≥ 50 paid: no refund, no mode needed
    assert not Refund.objects.exists()
    assert (invoice.remaining, invoice.status) == (D("50"), InvoiceStatus.PARTIALLY_PAID)


def test_rg24_total_credit_note_cancels_and_refunds_everything(
    make_invoice: MakeInvoice, secretary: User, manager: User
) -> None:
    invoice = pay(secretary, make_invoice(issued=True), "200")
    invoice = credit(manager, invoice, "200", refund_mode="transfer")
    assert (invoice.status, invoice.paid, invoice.remaining) == (
        InvoiceStatus.CANCELLED,
        D("0"),
        D("0"),
    )
    assert Refund.objects.get().amount == D("200")


# --- EF-57 audit ------------------------------------------------------------------------------


def test_ef57_issue_payment_and_credit_note_audited_without_clinical_details(
    make_invoice: MakeInvoice, secretary: User, manager: User, patient: Patient
) -> None:
    invoice = pay(secretary, make_invoice(issued=True), "200")
    credit(manager, invoice, "50", refund_mode="card", reason="Geste commercial")
    events = {event.action: event for event in AuditEvent.objects.all()}
    issued = events[AuditAction.INVOICE_ISSUE]
    assert (issued.resource_id, issued.details["number"]) == (str(invoice.pk), invoice.number)
    payment = events[AuditAction.PAYMENT_RECORD]
    assert payment.details["amount"] == "200.00" and payment.details["mode"] == "cash"
    note = events[AuditAction.CREDIT_NOTE_ISSUE]
    assert note.details["refund_amount"] == "50.00"
    flat = str([event.details for event in events.values()])
    for private in (patient.first_name, patient.last_name, "Geste commercial", "Consultation"):
        assert private not in flat


# --- EF-38 « Terminer et facturer » -----------------------------------------------------------


def _visit(doctor: User, patient: Patient, act: Act | None) -> Consultation:
    kind = AppointmentTypeFactory.create(default_act=act)
    appointment = AppointmentFactory.create(
        doctor=doctor, patient=patient, type=kind, status=AppointmentStatus.IN_CONSULTATION
    )
    return ConsultationFactory.create(doctor=doctor, patient=patient, appointment=appointment)


def test_ef38_finalize_and_invoice_creates_draft_with_default_act(
    doctor: User, patient: Patient, consultation_act: Act
) -> None:
    consultation = _visit(doctor, patient, consultation_act)
    invoice = services.finalize_and_invoice(doctor, consultation, consultation.version)
    consultation.refresh_from_db()
    assert consultation.status == ConsultationStatus.FINALIZED
    assert (invoice.status, invoice.consultation, invoice.patient) == (
        InvoiceStatus.DRAFT,
        consultation,
        patient,
    )
    assert [(line.act, line.quantity) for line in invoice.lines.all()] == [(consultation_act, 1)]
    assert invoice.total == D("200")
    assert consultation.appointment is not None
    assert consultation.appointment.status == AppointmentStatus.DONE


@pytest.mark.parametrize("case", ["no_appointment", "no_default_act", "inactive_act"])
def test_ef38_without_active_default_act_draft_has_no_line(
    doctor: User, patient: Patient, case: str
) -> None:
    if case == "no_appointment":
        consultation = ConsultationFactory.create(doctor=doctor, patient=patient)
    else:
        act = ActFactory.create(is_active=False) if case == "inactive_act" else None
        consultation = _visit(doctor, patient, act)
    invoice = services.finalize_and_invoice(doctor, consultation, consultation.version)
    assert not invoice.lines.exists() and invoice.total == D("0")


def test_ef38_already_finalized_refused(doctor: User, patient: Patient) -> None:
    consultation = ConsultationFactory.create(
        doctor=doctor, patient=patient, status=ConsultationStatus.FINALIZED
    )
    with pytest.raises(ConflictError) as error:
        services.finalize_and_invoice(doctor, consultation, consultation.version)
    assert_code(error, "consultation_already_finalized")
    assert not Invoice.objects.exists()


def test_ef38_rolls_back_when_the_invoice_cannot_be_created(
    doctor: User, patient: Patient, make_invoice: MakeInvoice, secretary: User
) -> None:
    consultation = ConsultationFactory.create(doctor=doctor, patient=patient)
    # A live invoice already holds the consultation (made by the secretary beforehand).
    make_invoice(consultation=consultation)
    with pytest.raises(ConflictError) as error:
        services.finalize_and_invoice(doctor, consultation, consultation.version)
    assert_code(error, "consultation_already_invoiced")
    consultation.refresh_from_db()
    assert consultation.status == ConsultationStatus.DRAFT  # both or neither
    assert not AuditEvent.objects.filter(action=AuditAction.CONSULTATION_FINALIZE).exists()


def test_ef38_role_without_billing_right_refused(patient: Patient) -> None:
    # Defence in depth: the view demands the consultation's author; the service also checks
    # « Créer une facture, enregistrer un paiement » (§3.2), which the Responsable lacks.
    manager = UserFactory.create(role=Role.RESPONSABLE)
    consultation = ConsultationFactory.create(patient=patient)
    with pytest.raises(PermissionDenied):
        services.finalize_and_invoice(manager, consultation, consultation.version)


# --- EF-50 balance -----------------------------------------------------------------------------


def test_ef50_patient_balance(
    make_invoice: MakeInvoice, secretary: User, manager: User, patient: Patient, ecg: Act
) -> None:
    pay(secretary, make_invoice(issued=True), "50")  # 150 due
    credit(manager, make_invoice(lines=[(ecg, 1)], issued=True), "100")  # 50 due
    make_invoice()  # draft: not due yet
    pay(secretary, make_invoice(issued=True), "200")  # paid
    summary = services.patient_balance(patient)
    assert summary["balance_due"] == D("200")
    assert summary["invoice_count"] == 3
    assert summary["total_invoiced"] == D("450")  # 200 + 150 - 100 + 200
    assert summary["total_paid"] == D("250")
