"""Demo invoices, payments, credit notes and refunds for `manage.py seed` (T-45; Annexe B
« 3 mois d’historique … factures »; RG-20 → RG-25).

Each demo finalized consultation (T-31) gets one invoice linked to it (EF-38), billed with the
default act of its appointment type, sometimes an extra act and a discount:

- a past visit: issued when the consultation was finalized, then paid in full on the day (most
  of them), partly paid, or still unpaid; a few get a credit note: a full one on an unpaid
  invoice (« Annulée ») or a partial one on a paid invoice, refunded the same day (RG-25);
- a visit of the reference day (`SEED_TODAY`, D-49): some are not invoiced yet (« À facturer »),
  some are drafts (RG-22: no number), the others issued and paid or not.

Every stored amount is computed like `billing.services` does (`compute_discount`,
`compute_status`); the database checks (RG-20, RG-24, RG-25, RG-22) hold for every row.
Invoices and credit notes are numbered `FAC-AAAA-NNNNN` / `AV-AAAA-NNNNN` from the same yearly
counters as the services, in the order they were issued (no gap, no duplicate).

Determinism: every choice depends only on the consultation id and its day. An invoice that
exists is never changed (RG-21): the seed only adds the missing ones, and a consultation that
already has a live invoice (a user's « Terminer et facturer ») is left alone.
"""

import random
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any

from django.db import transaction
from django.db.models import F, Q
from django.utils import timezone

from accounts.models import User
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
from billing.services import compute_discount, compute_status, money
from common.models import YearlyCounter
from common.seed import stable_id
from consultations.models import Consultation, ConsultationStatus
from patients.models import PatientStatus
from settings_app.models import Act

SECRETARY_KEY = "secretaire"
MANAGER_KEY = "responsable"

# Visits of the reference day, ranked from the latest: not invoiced yet, draft, issued
# (cumulative shares of the day's visits).
TODAY_NOT_INVOICED = 0.25
TODAY_DRAFT = 0.40
TODAY_PAID_SHARE = 0.6
# Past visits: paid in full, partly paid, unpaid (cumulative thresholds).
PAST_PAID = 0.82
PAST_PARTIAL = 0.90
EXTRA_ACT_SHARE = 0.12
EXTRA_ACTS = ("ECG", "GLY", "INJ", "PANS", "CERT")
DISCOUNT_SHARE = 0.06
DISCOUNTS = (
    (DiscountType.PERCENT, Decimal("10.00")),
    (DiscountType.PERCENT, Decimal("20.00")),
    (DiscountType.AMOUNT, Decimal("50.00")),
)
FULL_CREDIT_SHARE = 0.03  # of the unpaid past invoices
PARTIAL_CREDIT_SHARE = 0.03  # of the paid past invoices
CREDIT_DELAY = timedelta(days=2)
FULL_CREDIT_REASON = "Facture émise par erreur : consultation prise en charge par une convention"
PARTIAL_CREDIT_REASON = "Geste commercial accordé par le cabinet"
PARTIAL_CREDIT_AMOUNT = Decimal("50.00")
MODES = ((PaymentMode.CASH, 60), (PaymentMode.CARD, 25), (PaymentMode.CHEQUE, 10))
MODES_ALL = (*MODES, (PaymentMode.TRANSFER, 5))


@dataclass
class PlannedInvoice:
    invoice: Invoice
    lines: list[InvoiceLine]
    payments: list[Payment] = field(default_factory=list)
    credit: CreditNote | None = None
    refund: Refund | None = None


def _mode(rng: random.Random) -> str:
    return str(rng.choices([m for m, _ in MODES_ALL], weights=[w for _, w in MODES_ALL])[0])


def _reference(mode: str, rng: random.Random) -> str:
    if mode == PaymentMode.CHEQUE:
        return f"Chèque n° {rng.randrange(10**6, 10**7)}"
    if mode == PaymentMode.TRANSFER:
        return f"VIR-{rng.randrange(10**8, 10**9)}"
    return ""


def _demo_consultations(reference: date) -> list[Consultation]:
    from common.seed_agenda import plan

    appointments = {stable_id("appointment", slot.key) for slot in plan(reference)}
    ids = [stable_id("consultation", str(pk)) for pk in appointments]
    return list(
        Consultation.objects.filter(pk__in=ids, status=ConsultationStatus.FINALIZED)
        .select_related("patient", "doctor", "appointment__type__default_act")
        .order_by("finalized_at", "id")
    )


def _lines(
    invoice: Invoice, consultation: Consultation, acts: dict[str, Act], rng: random.Random
) -> list[InvoiceLine]:
    chosen: list[Act] = []
    appointment = consultation.appointment
    default = appointment.type.default_act if appointment else None
    chosen.append(default if default is not None and default.is_active else acts["CS"])
    if rng.random() < EXTRA_ACT_SHARE:
        chosen.append(acts[rng.choice(EXTRA_ACTS)])
    doctor = consultation.doctor
    return [
        InvoiceLine(
            id=stable_id("invoice-line", f"{invoice.pk}:{position}"),
            invoice=invoice,
            position=position,
            act=act,
            label=act.label,
            quantity=1,
            unit_price=act.price,
            amount=act.price,
            created_by=doctor,
            updated_by=doctor,
        )
        for position, act in enumerate(chosen, start=1)
    ]


def _settle(invoice: Invoice, status: str | None = None) -> None:
    """The stored amounts (RG-24, RG-25) and the status, as `billing.services._amounts`."""
    invoice.remaining = invoice.total - invoice.credited - invoice.paid
    invoice.status = status or compute_status(invoice)


def _plan_invoice(
    consultation: Consultation,
    reference: date,
    acts: dict[str, Act],
    users: dict[str, User],
    today_rank: float | None = None,
) -> PlannedInvoice | None:
    """`today_rank`: on the reference day, the visit's place in [0, 1) from the latest visit
    of the day; it decides « À facturer » / draft / issued, so each share is always there."""
    rng = random.Random(f"invoice:{consultation.pk}")  # noqa: S311 - reproducible fake data
    finalized_at = consultation.finalized_at or consultation.date
    day = timezone.localdate(finalized_at)
    today = day == reference
    draw = rng.random()  # drawn on every day: the rest of the generator stays as it was
    if today and today_rank is not None:
        draw = today_rank
    if today and draw < TODAY_NOT_INVOICED:
        return None  # « À facturer » on the reference day
    draft = today and draw < TODAY_DRAFT
    doctor = consultation.doctor
    invoice = Invoice(
        id=stable_id("invoice", str(consultation.pk)),
        patient=consultation.patient,
        consultation=consultation,
        created_by=doctor,
        updated_by=doctor,
    )
    lines = _lines(invoice, consultation, acts, rng)
    invoice.subtotal = sum((line.amount for line in lines), ZERO)
    if rng.random() < DISCOUNT_SHARE:
        invoice.discount_type, invoice.discount_value = rng.choice(DISCOUNTS)
    invoice.discount = compute_discount(
        invoice.subtotal, invoice.discount_type, invoice.discount_value
    )
    invoice.total = invoice.subtotal - invoice.discount
    planned = PlannedInvoice(invoice, lines)
    if draft:
        _settle(invoice, InvoiceStatus.DRAFT)
        return planned
    invoice.issued_at = finalized_at + timedelta(minutes=rng.randint(2, 15))
    invoice.number = "pending"  # numbered later, in issue order; makes `compute_status` see it
    if today:
        share = Decimal(1) if rng.random() < TODAY_PAID_SHARE else ZERO
    else:
        outcome = rng.random()
        share = (
            Decimal(1)
            if outcome < PAST_PAID
            else Decimal("0.5")
            if outcome < PAST_PARTIAL
            else ZERO
        )
    if share > 0:
        mode = _mode(rng)
        amount = money(invoice.total * share)
        planned.payments.append(
            Payment(
                id=stable_id("payment", str(invoice.pk)),
                invoice=invoice,
                amount=amount,
                mode=mode,
                paid_on=timezone.localdate(invoice.issued_at),
                received_by=users[SECRETARY_KEY],
                reference=_reference(mode, rng),
                created_by=users[SECRETARY_KEY],
                updated_by=users[SECRETARY_KEY],
            )
        )
        invoice.paid = amount
    credit_at = invoice.issued_at + CREDIT_DELAY
    if not today and timezone.localdate(credit_at) < reference:
        _plan_credit(planned, rng, credit_at, share, users)
    _settle(invoice)
    return planned


def _plan_credit(
    planned: PlannedInvoice,
    rng: random.Random,
    at: datetime,
    share: Decimal,
    users: dict[str, User],
) -> None:
    """RG-25: a full credit note on an unpaid invoice, or a partial one on a paid invoice with
    the excess paid refunded in the same step."""
    invoice = planned.invoice
    draw = rng.random()
    if share == 0 and draw < FULL_CREDIT_SHARE:
        amount, reason = invoice.total, FULL_CREDIT_REASON
    elif share == 1 and draw < PARTIAL_CREDIT_SHARE and invoice.total > PARTIAL_CREDIT_AMOUNT:
        amount, reason = PARTIAL_CREDIT_AMOUNT, PARTIAL_CREDIT_REASON
    else:
        return
    manager = users[MANAGER_KEY]
    planned.credit = CreditNote(
        id=stable_id("credit-note", str(invoice.pk)),
        invoice=invoice,
        number="pending",
        amount=amount,
        reason=reason,
        issued_at=at,
        created_by=manager,
        updated_by=manager,
    )
    invoice.credited = amount
    excess = invoice.paid - (invoice.total - amount)
    if excess > 0:
        secretary = users[SECRETARY_KEY]
        planned.refund = Refund(
            id=stable_id("refund", str(invoice.pk)),
            invoice=invoice,
            credit_note=planned.credit,
            amount=excess,
            mode=PaymentMode.CASH,
            refunded_on=timezone.localdate(at),
            refunded_by=secretary,
            created_by=secretary,
            updated_by=secretary,
        )
        invoice.paid -= excess


def _reserve(key: str, year: int, count: int) -> int:
    """The first of `count` consecutive numbers of the yearly counter (`common.counters`),
    taken under the same row lock as the services."""
    YearlyCounter.objects.bulk_create(
        [YearlyCounter(key=key, year=year, last_value=0)], ignore_conflicts=True
    )
    counter = YearlyCounter.objects.select_for_update().get(key=key, year=year)
    first = counter.last_value + 1
    counter.last_value += count
    counter.save(update_fields=["last_value"])
    return first


def _number(rows: list[Any], key: str, prefix: str) -> None:
    """Numbers `rows` (each with `issued_at`) per year, in issue order."""
    by_year: dict[int, list[Any]] = {}
    for row in sorted(rows, key=lambda r: (r.issued_at, str(r.pk))):
        by_year.setdefault(timezone.localtime(row.issued_at).year, []).append(row)
    for year, items in sorted(by_year.items()):
        first = _reserve(key, year, len(items))
        for offset, row in enumerate(items):
            row.number = f"{prefix}-{year}-{first + offset:05d}"


def seed_billing(users: dict[str, User], reference: date, report: Any) -> None:
    """Adds the missing demo invoices (with their lines, payments, credit notes, refunds)."""
    acts = {act.code: act for act in Act.objects.all()}
    consultations = _demo_consultations(reference)
    seeded = set(
        Invoice.objects.filter(
            pk__in=[stable_id("invoice", str(c.pk)) for c in consultations]
        ).values_list("pk", flat=True)
    )
    taken = set(
        Invoice.objects.filter(
            Q(consultation__in=consultations)
            & Q(is_archived=False)
            & ~Q(status=InvoiceStatus.CANCELLED)
        ).values_list("consultation_id", flat=True)
    )
    # Reference day: rank the visits from the latest one (the newest are not invoiced yet).
    of_the_day = [
        c.pk for c in consultations if timezone.localdate(c.finalized_at or c.date) == reference
    ][::-1]
    today_ranks = {pk: index / len(of_the_day) for index, pk in enumerate(of_the_day)}
    planned: list[PlannedInvoice] = []
    for consultation in consultations:
        pk = stable_id("invoice", str(consultation.pk))
        if pk in seeded:
            report.count("factures", created=False, changed=False)
            continue  # never changed once created (RG-21)
        if consultation.pk in taken or consultation.patient.status != PatientStatus.ACTIVE:
            continue  # a user's invoice, or a file archived or merged meanwhile
        item = _plan_invoice(consultation, reference, acts, users, today_ranks.get(consultation.pk))
        if item is not None:
            planned.append(item)
    if not planned:
        return
    with transaction.atomic():
        _number([p.invoice for p in planned if p.invoice.issued_at], "invoice", "FAC")
        _number([p.credit for p in planned if p.credit], "credit_note", "AV")
        Invoice.objects.bulk_create([p.invoice for p in planned], batch_size=1000)
        InvoiceLine.objects.bulk_create(
            [line for p in planned for line in p.lines], batch_size=2000
        )
        Payment.objects.bulk_create([pay for p in planned for pay in p.payments], batch_size=2000)
        CreditNote.objects.bulk_create([p.credit for p in planned if p.credit])
        Refund.objects.bulk_create([p.refund for p in planned if p.refund])
        # Lists show the newest invoices first (`-created_at`): date them when they were issued.
        Invoice.objects.filter(
            pk__in=[p.invoice.pk for p in planned], issued_at__isnull=False
        ).update(created_at=F("issued_at"))
    for item in planned:
        report.count("factures", created=True, changed=True)
        if item.payments:
            report.count("paiements", created=True, changed=True)
        if item.credit:
            report.count("avoirs", created=True, changed=True)
