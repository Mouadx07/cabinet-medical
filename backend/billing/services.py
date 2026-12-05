"""Billing business rules (EF-38, EF-46 → EF-51, RG-20 → RG-25, RG-27, D-54).

- Totals (RG-20): subtotal = Σ quantity x unit price; the discount is an amount or a
  percentage of the subtotal (rounded half up to the centime); it never exceeds the subtotal;
  total = subtotal - discount ≥ 0. Always recomputed here; anything a client sends is ignored.
- Lines copy the act's label and price from the catalog; an inactive act cannot be billed.
- Draft → issued (RG-21, RG-22): at least one line; numbered `FAC-AAAA-NNNNN` from the
  yearly counter row locked until the transaction ends (no gap, no duplicate); immutable
  afterwards. A total of zero may be issued (D-54): the invoice is then « Payée ».
- Payments (RG-23): > 0, ≤ remaining, dated today at the latest, on an issued invoice that is
  not cancelled.
- Credit notes (RG-25, EF-49): > 0, ≤ total - credit notes already issued, with a reason;
  numbered `AV-AAAA-NNNNN`. When what was paid exceeds the new net total, the excess is
  refunded in the same transaction, which needs `refund_mode`.
- Status (RG-24), derived from the amounts: Brouillon (no number) → Annulée (total > 0 and
  fully credited) → Payée (nothing left to pay) → Partiellement payée (something paid) →
  Émise.
- Every mutation locks the invoice row; the stored amounts (`credited`, `paid`, `remaining`)
  are recomputed from the payments, credit notes and refunds in that same transaction.
"""

from collections.abc import Sequence
from datetime import date, datetime, time, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from django.db import transaction
from django.db.models import Count, DecimalField, Exists, OuterRef, QuerySet, Subquery, Sum, Value
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from audit.models import AuditAction, AuditResult
from audit.services import log
from billing.models import (
    ZERO,
    CreditNote,
    DiscountType,
    Invoice,
    InvoiceLine,
    InvoiceStatus,
    Payment,
    PaymentMode,
    Refund,
)
from common.counters import next_value
from common.errors import BusinessRuleError, ConflictError
from common.locking import StaleVersionError, update_with_version
from common.permissions_matrix import Perm, permission_for
from consultations import services as consultations
from consultations.models import Consultation
from documents import pdf
from patients.models import Patient
from patients.services import ensure_editable
from settings_app.models import Act

CENT = Decimal("0.01")
HUNDRED = Decimal("100")
SETTLED = (InvoiceStatus.PAID, InvoiceStatus.CANCELLED)
OPEN_STATUSES = (InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID)

DISCOUNT_TOO_HIGH = "La remise ne peut pas dépasser le sous-total."
PERCENT_TOO_HIGH = "Une remise en pourcentage ne dépasse pas 100 %."
ACT_INACTIVE = "L’acte « {code} » est désactivé : il ne peut plus être facturé."
OTHER_PATIENT = "Cette consultation concerne un autre patient."
ALREADY_INVOICED = "Cette consultation a déjà une facture."
NOT_DRAFT = "Cette facture est émise : elle ne peut plus être modifiée."
ARCHIVED = "Cette facture brouillon est archivée."
EMPTY = "Ajoutez au moins un acte avant d’émettre la facture."
NOT_ISSUED = "Cette facture n’est pas encore émise."
CANCELLED = "Cette facture est annulée par avoir."
AMOUNT_POSITIVE = "Le montant doit être strictement positif."
OVERPAYMENT = "Le montant dépasse le reste à payer ({remaining})."
FUTURE_DATE = "La date ne peut pas être postérieure à aujourd’hui."
CREDIT_TOO_HIGH = "Le montant dépasse ce qui reste à annuler sur cette facture ({available})."
REASON_REQUIRED = "Le motif de l’avoir est obligatoire."
REFUND_MODE_REQUIRED = (
    "Le patient a déjà payé plus que le nouveau total : indiquez le mode du remboursement de "
    "{amount}."
)
DISCOUNT_NEGATIVE = "La remise ne peut pas être négative."
NO_BILLING_RIGHT = "Vous n’avez pas l’autorisation de créer une facture."


def money(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def french_amount(value: Decimal) -> str:
    """« 1 250,00 MAD » for messages (the coding conventions §6)."""
    from documents.templatetags.pdf_format import mad

    return mad(value)


# --- Totals (RG-20) -----------------------------------------------------------------------


def compute_discount(subtotal: Decimal, discount_type: str, discount_value: Decimal) -> Decimal:
    """The discount in MAD. Above the subtotal (or above 100 %) → 400 (RG-20)."""
    if discount_value < 0:
        raise BusinessRuleError(
            "invalid_discount", DISCOUNT_NEGATIVE, fields={"discount_value": [DISCOUNT_NEGATIVE]}
        )
    if discount_type == DiscountType.PERCENT:
        if discount_value > HUNDRED:
            raise BusinessRuleError(
                "discount_exceeds_subtotal",
                PERCENT_TOO_HIGH,
                fields={"discount_value": [PERCENT_TOO_HIGH]},
            )
        return money(subtotal * discount_value / HUNDRED)
    discount = money(discount_value)
    if discount > subtotal:
        raise BusinessRuleError(
            "discount_exceeds_subtotal",
            DISCOUNT_TOO_HIGH,
            fields={"discount_value": [DISCOUNT_TOO_HIGH]},
        )
    return discount


def compute_status(invoice: Invoice) -> str:
    """RG-24, from the stored amounts (D-54: Annulée needs a total above zero)."""
    if invoice.number is None:
        return InvoiceStatus.DRAFT
    if invoice.total > 0 and invoice.credited == invoice.total:
        return InvoiceStatus.CANCELLED
    if invoice.remaining == 0:
        return InvoiceStatus.PAID
    if invoice.paid > 0:
        return InvoiceStatus.PARTIALLY_PAID
    return InvoiceStatus.ISSUED


def _sum(queryset: QuerySet[Any]) -> Decimal:
    value = queryset.aggregate(total=Sum("amount"))["total"]
    return money(value) if value is not None else ZERO


def _amounts(invoice: Invoice) -> dict[str, Any]:
    """Every computed amount of the invoice, from its lines, payments, credits and refunds."""
    subtotal = _sum(InvoiceLine.objects.filter(invoice=invoice))
    discount = compute_discount(subtotal, invoice.discount_type, invoice.discount_value)
    total = subtotal - discount
    credited = _sum(CreditNote.objects.filter(invoice=invoice))
    paid = _sum(Payment.objects.filter(invoice=invoice)) - _sum(
        Refund.objects.filter(invoice=invoice)
    )
    values: dict[str, Any] = {
        "subtotal": subtotal,
        "discount": discount,
        "total": total,
        "credited": credited,
        "paid": paid,
        "remaining": total - credited - paid,
    }
    probe = Invoice(number=invoice.number, **values)
    values["status"] = compute_status(probe)
    return values


def _refresh(actor: Any, invoice: Invoice, **changes: Any) -> Invoice:
    """Save `changes` and the recomputed amounts and status, checking the locked version."""
    for field, value in changes.items():
        setattr(invoice, field, value)
    values = {**changes, **_amounts(invoice)}
    return update_with_version(invoice, invoice.version, actor, **values)


# --- Helpers ------------------------------------------------------------------------------


def _locked(invoice: Invoice) -> Invoice:
    return Invoice.objects.select_for_update(of=("self",)).get(pk=invoice.pk)


def _check_version(invoice: Invoice, version: int) -> None:
    if invoice.version != version:
        raise StaleVersionError(invoice)


def _ensure_draft(invoice: Invoice) -> None:
    if invoice.status != InvoiceStatus.DRAFT:
        raise ConflictError("invoice_issued", NOT_DRAFT)
    if invoice.is_archived:
        raise ConflictError("invoice_archived", ARCHIVED)


def _ensure_open(invoice: Invoice) -> None:
    """Payments and credit notes need an issued invoice that is not cancelled."""
    if invoice.status == InvoiceStatus.DRAFT:
        raise ConflictError("invoice_not_issued", NOT_ISSUED)
    if invoice.status == InvoiceStatus.CANCELLED:
        raise ConflictError("invoice_cancelled", CANCELLED)


def _check_acts(lines: Sequence[dict[str, Any]]) -> None:
    for line in lines:
        act: Act = line["act"]
        if not act.is_active:
            message = ACT_INACTIVE.format(code=act.code)
            raise BusinessRuleError("act_inactive", message, fields={"lines": [message]})


def _create_lines(actor: Any, invoice: Invoice, lines: Sequence[dict[str, Any]]) -> None:
    """Label and unit price come from the catalog, never from the client (EF-45, RG-20)."""
    InvoiceLine.objects.bulk_create(
        [
            InvoiceLine(
                invoice=invoice,
                position=index,
                act=line["act"],
                label=line["act"].label,
                quantity=line.get("quantity", 1),
                unit_price=line["act"].price,
                amount=money(line["act"].price * line.get("quantity", 1)),
                created_by=actor,
                updated_by=actor,
            )
            for index, line in enumerate(lines, start=1)
        ]
    )


def _ensure_consultation_free(consultation: Consultation, exclude: Any = None) -> None:
    live = Invoice.objects.filter(consultation=consultation, is_archived=False).exclude(
        status=InvoiceStatus.CANCELLED
    )
    if live.exclude(pk=exclude).exists():
        raise ConflictError("consultation_already_invoiced", ALREADY_INVOICED)


# --- Drafts (EF-46) -----------------------------------------------------------------------


def create_draft(
    actor: Any,
    patient: Patient,
    *,
    consultation: Consultation | None = None,
    lines: Sequence[dict[str, Any]] = (),
    discount_type: str = DiscountType.AMOUNT,
    discount_value: Decimal = ZERO,
) -> Invoice:
    """A new unnumbered draft for `patient`, optionally linked to one of their consultations."""
    with transaction.atomic():
        locked_patient = (
            Patient.objects.select_for_update(of=("self",))
            .select_related("merged_into")
            .get(pk=patient.pk)
        )
        ensure_editable(locked_patient)
        if consultation is not None:
            consultation = Consultation.objects.select_for_update().get(pk=consultation.pk)
            if consultation.patient_id != patient.pk:
                raise BusinessRuleError(
                    "consultation_other_patient",
                    OTHER_PATIENT,
                    fields={"consultation": [OTHER_PATIENT]},
                )
            _ensure_consultation_free(consultation)
        _check_acts(lines)
        invoice = Invoice.objects.create(
            patient=locked_patient,
            consultation=consultation,
            discount_type=discount_type,
            discount_value=ZERO,
            created_by=actor,
            updated_by=actor,
        )
        _create_lines(actor, invoice, lines)
        invoice.discount_value = discount_value
        values = _amounts(invoice)  # validates the discount against the new subtotal
        Invoice.objects.filter(pk=invoice.pk).update(discount_value=discount_value, **values)
        invoice.refresh_from_db()
    return invoice


def update_draft(
    actor: Any,
    invoice: Invoice,
    version: int,
    *,
    lines: Sequence[dict[str, Any]] | None = None,
    discount_type: str | None = None,
    discount_value: Decimal | None = None,
) -> Invoice:
    """Replace the lines and/or the discount of a draft (`version` required, RG-26)."""
    with transaction.atomic():
        current = _locked(invoice)
        _ensure_draft(current)
        _check_version(current, version)
        if lines is not None:
            _check_acts(lines)
            # Still a draft, nothing was issued (RG-21): its lines are simply replaced.
            InvoiceLine.objects.filter(invoice=current).delete()
            _create_lines(actor, current, lines)
        changes: dict[str, Any] = {}
        if discount_type is not None:
            changes["discount_type"] = discount_type
        if discount_value is not None:
            changes["discount_value"] = discount_value
        return _refresh(actor, current, **changes)


def archive_draft(actor: Any, invoice: Invoice, version: int) -> Invoice:
    """RG-27 (D-54): a wrong draft is kept but hidden; its consultation is free again."""
    with transaction.atomic():
        current = _locked(invoice)
        _ensure_draft(current)
        _check_version(current, version)
        return update_with_version(current, version, actor, is_archived=True)


# --- Issue (RG-21, RG-22) -----------------------------------------------------------------


def next_invoice_number(year: int) -> str:
    return f"FAC-{year}-{next_value('invoice', year):05d}"


def next_credit_note_number(year: int) -> str:
    return f"AV-{year}-{next_value('credit_note', year):05d}"


def issue(actor: Any, invoice: Invoice, version: int) -> Invoice:
    with transaction.atomic():
        current = _locked(invoice)
        _ensure_draft(current)
        _check_version(current, version)
        if not InvoiceLine.objects.filter(invoice=current).exists():
            raise BusinessRuleError("invoice_empty", EMPTY, fields={"lines": [EMPTY]})
        now = timezone.now()
        number = next_invoice_number(timezone.localtime(now).year)
        issued = _refresh(actor, current, number=number, issued_at=now)
        log(
            actor,
            AuditAction.INVOICE_ISSUE,
            issued,
            AuditResult.SUCCESS,
            {"number": number, "total": str(issued.total)},
        )
    return issued


# --- Payments (RG-23, EF-48) --------------------------------------------------------------


def record_payment(
    actor: Any,
    invoice: Invoice,
    *,
    amount: Decimal,
    mode: str,
    paid_on: date,
    reference: str = "",
) -> Payment:
    amount = money(amount)
    if amount <= 0:
        raise BusinessRuleError(
            "invalid_amount", AMOUNT_POSITIVE, fields={"amount": [AMOUNT_POSITIVE]}
        )
    if paid_on > timezone.localdate():
        raise BusinessRuleError("future_date", FUTURE_DATE, fields={"paid_on": [FUTURE_DATE]})
    with transaction.atomic():
        current = _locked(invoice)
        _ensure_open(current)
        if amount > current.remaining:
            message = OVERPAYMENT.format(remaining=french_amount(current.remaining))
            raise BusinessRuleError("overpayment", message, fields={"amount": [message]})
        payment = Payment.objects.create(
            invoice=current,
            amount=amount,
            mode=mode,
            paid_on=paid_on,
            reference=reference.strip(),
            received_by=actor,
            created_by=actor,
            updated_by=actor,
        )
        updated = _refresh(actor, current)
        log(
            actor,
            AuditAction.PAYMENT_RECORD,
            payment,
            AuditResult.SUCCESS,
            {
                "invoice_id": str(updated.pk),
                "invoice_number": updated.number,
                "amount": str(amount),
                "mode": mode,
                "status": updated.status,
            },
        )
    return payment


# --- Credit notes and refunds (RG-25, EF-49) ----------------------------------------------


def issue_credit_note(
    actor: Any,
    invoice: Invoice,
    *,
    amount: Decimal,
    reason: str,
    refund_mode: str | None = None,
) -> CreditNote:
    amount = money(amount)
    reason = reason.strip()
    if not reason:
        raise BusinessRuleError(
            "reason_required", REASON_REQUIRED, fields={"reason": [REASON_REQUIRED]}
        )
    if amount <= 0:
        raise BusinessRuleError(
            "invalid_amount", AMOUNT_POSITIVE, fields={"amount": [AMOUNT_POSITIVE]}
        )
    with transaction.atomic():
        current = _locked(invoice)
        _ensure_open(current)
        available = current.total - current.credited
        if amount > available:
            message = CREDIT_TOO_HIGH.format(available=french_amount(available))
            raise BusinessRuleError(
                "credit_note_exceeds_total", message, fields={"amount": [message]}
            )
        refund_amount = current.paid - (available - amount)  # paid - new net total
        if refund_amount > 0 and not refund_mode:
            message = REFUND_MODE_REQUIRED.format(amount=french_amount(refund_amount))
            raise BusinessRuleError(
                "refund_mode_required", message, fields={"refund_mode": [message]}
            )
        now = timezone.now()
        note = CreditNote.objects.create(
            invoice=current,
            number=next_credit_note_number(timezone.localtime(now).year),
            amount=amount,
            reason=reason,
            issued_at=now,
            created_by=actor,
            updated_by=actor,
        )
        refund = None
        if refund_amount > 0:
            refund = Refund.objects.create(
                invoice=current,
                credit_note=note,
                amount=refund_amount,
                mode=str(refund_mode),
                refunded_on=timezone.localdate(now),
                refunded_by=actor,
                created_by=actor,
                updated_by=actor,
            )
        updated = _refresh(actor, current)
        log(
            actor,
            AuditAction.CREDIT_NOTE_ISSUE,
            note,
            AuditResult.SUCCESS,
            {
                "number": note.number,
                "invoice_id": str(updated.pk),
                "invoice_number": updated.number,
                "amount": str(amount),
                "refund_amount": str(refund.amount) if refund else "0.00",
                "status": updated.status,
            },
        )
    return note


# --- EF-38 « Terminer et facturer » -------------------------------------------------------


def default_act(consultation: Consultation) -> Act | None:
    """The default act of the consultation's appointment type, if any and still active."""
    appointment = consultation.appointment
    if appointment is None:
        return None
    act = appointment.type.default_act
    return act if act is not None and act.is_active else None


def finalize_and_invoice(actor: Any, consultation: Consultation, version: int) -> Invoice:
    """Finalize the consultation and create its draft invoice, both or neither (EF-38).
    Without an active default act, the draft has no line (D-54)."""
    require_billing_manage(actor)
    with transaction.atomic():
        finalized = consultations.finalize(actor, consultation, version)
        finalized = Consultation.objects.select_related(
            "patient", "appointment__type__default_act"
        ).get(pk=finalized.pk)
        act = default_act(finalized)
        return create_draft(
            actor,
            finalized.patient,
            consultation=finalized,
            lines=[{"act": act, "quantity": 1}] if act else [],
        )


# --- PDFs (EF-46, EF-48, EF-51) -----------------------------------------------------------


def _user_name(user: Any) -> str:
    return str(user.get_full_name() or user.email) if user else ""


def _identity_only(actor: Any) -> bool:
    """D-10: a role that may not see patient files (the Responsable) gets name and file
    number only on a printed invoice or receipt."""
    return permission_for(actor, "patients.view") == Perm.NO


def print_invoice(actor: Any, invoice: Invoice) -> bytes:
    """The PDF of an issued invoice; each print is audited (EF-57 « impression »)."""
    if invoice.number is None or invoice.issued_at is None:  # a draft (RG-22)
        raise ConflictError("invoice_not_issued", NOT_ISSUED)
    lines = list(invoice.lines.order_by("position"))
    content = pdf.invoice_pdf(
        {
            "number": invoice.number,
            "issued_at": invoice.issued_at,
            "patient": invoice.patient,
            "status": invoice.get_status_display(),
            "lines": [
                {
                    "label": line.label,
                    "quantity": line.quantity,
                    "unit_price": line.unit_price,
                    "amount": line.amount,
                }
                for line in lines
            ],
            "subtotal": invoice.subtotal,
            "discount": invoice.discount,
            "total": invoice.total,
            "credited": invoice.credited,
            "paid": invoice.paid,
            "remaining": invoice.remaining,
            "identity_only": _identity_only(actor),
        }
    )
    log(
        actor,
        AuditAction.DOCUMENT_PRINT,
        invoice,
        AuditResult.SUCCESS,
        {"kind": "invoice", "number": invoice.number},
    )
    return content


def remaining_after(payment: Payment) -> Decimal:
    """What was left to pay right after `payment` (a reprinted receipt shows the same)."""
    invoice = payment.invoice
    up_to = {"invoice": invoice, "created_at__lte": payment.created_at}
    credited = _sum(CreditNote.objects.filter(**up_to))
    paid = _sum(Payment.objects.filter(**up_to)) - _sum(Refund.objects.filter(**up_to))
    return max(invoice.total - credited - paid, ZERO)


def print_receipt(actor: Any, payment: Payment) -> bytes:
    """The receipt of one payment (EF-48), audited like every print."""
    invoice = payment.invoice
    content = pdf.receipt_pdf(
        {
            "invoice_number": invoice.number or "",
            "patient": invoice.patient,
            "paid_at": payment.paid_on,
            "amount": payment.amount,
            "mode": payment.get_mode_display(),
            "received_by": _user_name(payment.received_by),
            "remaining": remaining_after(payment),
            "reference": payment.reference,
            "created_at": payment.created_at,
            "identity_only": _identity_only(actor),
        }
    )
    log(
        actor,
        AuditAction.DOCUMENT_PRINT,
        payment,
        AuditResult.SUCCESS,
        {"kind": "receipt", "invoice_number": invoice.number},
    )
    return content


# --- Patient history and balance (EF-50) --------------------------------------------------


def _open(queryset: QuerySet[Invoice]) -> QuerySet[Invoice]:
    return queryset.filter(status__in=OPEN_STATUSES)


def invoice_summary(queryset: QuerySet[Invoice]) -> list[dict[str, Any]]:
    """Count, Σ total and Σ remaining per status of a (filtered) invoice list (EF-46 list).

    Statuses come in their workflow order; a status without invoices is left out.
    """
    rows = {
        row["status"]: row
        for row in queryset.order_by()
        .values("status")
        .annotate(count=Count("id"), total=Sum("total"), remaining=Sum("remaining"))
    }
    return [
        {
            "status": status.value,
            "status_label": status.label,
            "count": rows[status.value]["count"],
            "total": money(rows[status.value]["total"] or ZERO),
            "remaining": money(rows[status.value]["remaining"] or ZERO),
        }
        for status in InvoiceStatus
        if status.value in rows
    ]


def balance_due(patient: Patient) -> Decimal:
    """Σ what is left to pay on the patient's issued invoices."""
    value = _open(Invoice.objects.filter(patient=patient)).aggregate(total=Sum("remaining"))
    return value["total"] if value["total"] is not None else ZERO


def patient_balance(patient: Patient) -> dict[str, Any]:
    """EF-50: the patient's balance due and totals, over their issued invoices."""
    issued = Invoice.objects.filter(patient=patient).exclude(status=InvoiceStatus.DRAFT)
    sums = issued.aggregate(total=Sum("total"), credited=Sum("credited"), paid=Sum("paid"))
    return {
        "patient": patient,
        "balance_due": balance_due(patient),
        "invoice_count": issued.count(),
        "total_invoiced": (sums["total"] or ZERO) - (sums["credited"] or ZERO),
        "total_paid": sums["paid"] or ZERO,
    }


def balance_subquery(patient_ref: Any) -> Any:
    """`balance_due` as a subquery, to annotate a list of patients in one query."""
    open_invoices = (
        _open(Invoice.objects.filter(patient=patient_ref))
        .order_by()
        .values("patient")
        .annotate(total=Sum("remaining"))
        .values("total")
    )
    return Coalesce(
        Subquery(open_invoices, output_field=DecimalField(max_digits=12, decimal_places=2)),
        Value(ZERO),
        output_field=DecimalField(max_digits=12, decimal_places=2),
    )


def patient_invoices(patient: Patient) -> QuerySet[Invoice]:
    """Every invoice of the patient except archived drafts, newest first."""
    return Invoice.objects.filter(patient=patient, is_archived=False).order_by("-created_at", "-id")


# --- Cash closing (EF-51, D-54) -----------------------------------------------------------


def _day_bounds(day: date) -> tuple[datetime, datetime]:
    zone = timezone.get_current_timezone()
    start = timezone.make_aware(datetime.combine(day, time.min), zone)
    return start, start + timedelta(days=1)


def cash_closing(day: date) -> dict[str, Any]:
    """Payments and refunds of one Casablanca day, per mode, and the net cash of the day."""
    payments = Payment.objects.filter(paid_on=day)
    refunds = Refund.objects.filter(refunded_on=day)
    paid_by_mode = {
        row["mode"]: (row["total"], row["count"])
        for row in payments.values("mode").annotate(total=Sum("amount"), count=Count("id"))
    }
    refunded_by_mode = {
        row["mode"]: row["total"] for row in refunds.values("mode").annotate(total=Sum("amount"))
    }
    modes = []
    for mode in PaymentMode:
        paid, count = paid_by_mode.get(mode.value, (ZERO, 0))
        refunded = refunded_by_mode.get(mode.value, ZERO)
        modes.append(
            {
                "mode": mode.value,
                "label": mode.label,
                "count": count,
                "paid": money(paid),
                "refunded": money(refunded),
                "net": money(paid - refunded),
            }
        )
    total_paid = sum((row["paid"] for row in modes), ZERO)
    total_refunded = sum((row["refunded"] for row in modes), ZERO)
    return {
        "date": day,
        "modes": modes,
        "payment_count": sum(row["count"] for row in modes),
        "total_paid": total_paid,
        "total_refunded": total_refunded,
        "net": total_paid - total_refunded,
    }


def print_cash_closing(actor: Any, day: date) -> bytes:
    data = cash_closing(day)
    content = pdf.cash_closing_pdf(
        {
            "date": day,
            "modes": data["modes"],
            "payment_count": data["payment_count"],
            "total_paid": data["total_paid"],
            "total_refunded": data["total_refunded"],
            "net": data["net"],
            "printed_by": _user_name(actor),
        }
    )
    log(
        actor,
        AuditAction.DOCUMENT_PRINT,
        None,
        AuditResult.SUCCESS,
        {"kind": "cash_closing", "day": day.isoformat()},
        resource_type="cash_closing",
        resource_id=day.isoformat(),
    )
    return content


# --- Home cards (cahier §9.3, D-04) -------------------------------------------------------


def consultations_to_invoice(day: date) -> QuerySet[Consultation]:
    """Consultations finalized on `day` that have no live invoice yet."""
    start, end = _day_bounds(day)
    live = Invoice.objects.filter(consultation=OuterRef("pk"), is_archived=False).exclude(
        status=InvoiceStatus.CANCELLED
    )
    return (
        Consultation.objects.filter(finalized_at__gte=start, finalized_at__lt=end)
        .exclude(Exists(live))
        .select_related("patient")
        .order_by("finalized_at")
    )


def collected_between(start: date, end: date) -> Decimal:
    """KPI « Encaissements » (§5.9): the sum of the payments dated in [start, end]. Refunds
    are shown apart, in the cash closing (EF-51)."""
    return _sum(Payment.objects.filter(paid_on__range=(start, end)))


def unpaid() -> tuple[Decimal, int]:
    """Σ remaining of the issued invoices not settled, and how many (KPI « Impayés »)."""
    result = _open(Invoice.objects.all()).aggregate(total=Sum("remaining"), count=Count("id"))
    return (result["total"] or ZERO, result["count"])


def require_billing_manage(actor: Any) -> None:
    if permission_for(actor, "billing.manage") != Perm.YES:
        raise PermissionDenied(NO_BILLING_RIGHT)
