"""Billing (M-08: EF-45 → EF-51, RG-20 → RG-25, cahier §11 Facture, Ligne de facture, Paiement,
Avoir, D-54).

- An invoice starts as an unnumbered draft (RG-22). Its lines copy the act's label and price
  from the catalog (EF-45); every amount is computed by `billing.services`, never taken from
  the client (RG-20).
- Issuing numbers it `FAC-AAAA-NNNNN` and freezes it (RG-21): afterwards only payments, credit
  notes and refunds are added.
- `credited`, `paid` and `remaining` are kept in step with the payments, credit notes and
  refunds by the services, in the same locked transaction, so lists, balances and KPIs read
  them without aggregating (RG-24, RG-25):
      net total = total - credited;  paid = Σ payments - Σ refunds;  remaining = net - paid.
- `status` is derived from those amounts by `services.compute_status` (RG-24), never set by
  a client.
- A wrong draft is archived, never deleted (RG-27, D-54); an issued invoice cannot be.

Invoice lines hold act labels only: nothing here is clinical (D-11).
"""

from decimal import Decimal
from typing import ClassVar

from django.conf import settings
from django.db import models
from django.db.models import F, Q

from common.models import BaseModel

INVOICE_NUMBER_PATTERN = r"^FAC-[0-9]{4}-[0-9]{5}$"
CREDIT_NOTE_NUMBER_PATTERN = r"^AV-[0-9]{4}-[0-9]{5}$"
MAX_QUANTITY = 99
ZERO = Decimal("0.00")


def _money(verbose_name: str, **kwargs: object) -> models.DecimalField:
    return models.DecimalField(verbose_name, max_digits=10, decimal_places=2, **kwargs)  # type: ignore[arg-type]


class InvoiceStatus(models.TextChoices):
    DRAFT = "draft", "Brouillon"
    ISSUED = "issued", "Émise"
    PARTIALLY_PAID = "partially_paid", "Partiellement payée"
    PAID = "paid", "Payée"
    CANCELLED = "cancelled", "Annulée"


class DiscountType(models.TextChoices):
    AMOUNT = "amount", "Montant"
    PERCENT = "percent", "Pourcentage"


class PaymentMode(models.TextChoices):
    CASH = "cash", "Espèces"
    CARD = "card", "Carte"
    CHEQUE = "cheque", "Chèque"
    TRANSFER = "transfer", "Virement"


class Invoice(BaseModel):
    patient = models.ForeignKey(
        "patients.Patient",
        verbose_name="patient",
        on_delete=models.PROTECT,
        related_name="invoices",  # visible to the merge (EF-16): hidden relations are skipped
    )
    consultation = models.ForeignKey(
        "consultations.Consultation",
        verbose_name="consultation",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="invoices",
    )
    number = models.CharField("numéro", max_length=14, null=True, blank=True, unique=True)
    status = models.CharField(
        "statut", max_length=14, choices=InvoiceStatus.choices, default=InvoiceStatus.DRAFT
    )
    issued_at = models.DateTimeField("date d’émission", null=True, blank=True)
    discount_type = models.CharField(
        "type de remise", max_length=7, choices=DiscountType.choices, default=DiscountType.AMOUNT
    )
    discount_value = _money("remise saisie", default=ZERO)
    subtotal = _money("sous-total", default=ZERO)
    discount = _money("remise", default=ZERO)
    total = _money("total", default=ZERO)
    credited = _money("total des avoirs", default=ZERO)
    paid = _money("payé", default=ZERO)
    remaining = _money("reste à payer", default=ZERO)
    is_archived = models.BooleanField("archivée", default=False)

    class Meta:
        verbose_name = "facture"
        ordering: ClassVar[list[str]] = ["-created_at"]
        indexes: ClassVar[list[models.Index]] = [
            models.Index(fields=["patient", "-created_at"], name="invoice_patient_idx"),
            models.Index(fields=["status", "-created_at"], name="invoice_status_idx"),
            models.Index(fields=["issued_at"], name="invoice_issued_at_idx"),
        ]
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.CheckConstraint(
                condition=Q(status__in=InvoiceStatus.values), name="invoice_status_valid"
            ),
            models.CheckConstraint(
                condition=Q(discount_type__in=DiscountType.values),
                name="invoice_discount_type_valid",
            ),
            models.CheckConstraint(
                condition=Q(number__isnull=True) | Q(number__regex=INVOICE_NUMBER_PATTERN),
                name="invoice_number_format",
            ),
            # RG-22: a draft has no number; an issued invoice has a number and an issue date.
            models.CheckConstraint(
                condition=(
                    Q(status=InvoiceStatus.DRAFT)
                    & Q(number__isnull=True)
                    & Q(issued_at__isnull=True)
                )
                | (
                    ~Q(status=InvoiceStatus.DRAFT)
                    & Q(number__isnull=False)
                    & Q(issued_at__isnull=False)
                ),
                name="invoice_number_iff_issued",
            ),
            # RG-27 / RG-21 (D-54): only a draft is archived.
            models.CheckConstraint(
                condition=Q(is_archived=False) | Q(status=InvoiceStatus.DRAFT),
                name="invoice_archived_only_draft",
            ),
            # RG-20: amounts.
            models.CheckConstraint(
                condition=Q(discount_value__gte=0)
                & (Q(discount_type=DiscountType.AMOUNT) | Q(discount_value__lte=100)),
                name="invoice_discount_value_range",
            ),
            models.CheckConstraint(
                condition=Q(subtotal__gte=0)
                & Q(discount__gte=0)
                & Q(discount__lte=F("subtotal"))
                & Q(total=F("subtotal") - F("discount")),
                name="invoice_total_formula",
            ),
            # RG-24 / RG-25: credited ≤ total, remaining = total - credited - paid ≥ 0.
            models.CheckConstraint(
                condition=Q(credited__gte=0)
                & Q(credited__lte=F("total"))
                & Q(paid__gte=0)
                & Q(remaining__gte=0)
                & Q(remaining=F("total") - F("credited") - F("paid")),
                name="invoice_balance_formula",
            ),
            # One live invoice per consultation (« Terminer et facturer », EF-38): an
            # archived draft or a cancelled invoice frees it.
            models.UniqueConstraint(
                fields=["consultation"],
                condition=Q(consultation__isnull=False)
                & Q(is_archived=False)
                & ~Q(status=InvoiceStatus.CANCELLED),
                name="invoice_one_live_per_consultation",
            ),
        ]

    def __str__(self) -> str:
        return self.number or f"Facture brouillon {self.pk}"

    @property
    def net_total(self) -> Decimal:
        return self.total - self.credited


class InvoiceLine(BaseModel):
    """Act x quantity x unit price (EF-46). Label and price are copied from the act."""

    invoice = models.ForeignKey(
        Invoice, verbose_name="facture", on_delete=models.PROTECT, related_name="lines"
    )
    position = models.PositiveSmallIntegerField("position")
    act = models.ForeignKey(
        "settings_app.Act", verbose_name="acte", on_delete=models.PROTECT, related_name="+"
    )
    label = models.CharField("libellé", max_length=150)
    quantity = models.PositiveSmallIntegerField("quantité", default=1)
    unit_price = _money("prix unitaire")
    amount = _money("montant")

    class Meta:
        verbose_name = "ligne de facture"
        ordering: ClassVar[list[str]] = ["position"]
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.UniqueConstraint(
                fields=["invoice", "position"], name="invoiceline_position_uniq"
            ),
            models.CheckConstraint(
                condition=Q(quantity__gte=1) & Q(quantity__lte=MAX_QUANTITY),
                name="invoiceline_quantity_range",
            ),
            models.CheckConstraint(
                condition=Q(unit_price__gte=0) & Q(amount=F("quantity") * F("unit_price")),
                name="invoiceline_amount_formula",
            ),
        ]

    def __str__(self) -> str:
        return f"Ligne {self.position} de {self.invoice_id}"


class Payment(BaseModel):
    """RG-23: strictly positive, at most the remaining amount, dated today at the latest."""

    invoice = models.ForeignKey(
        Invoice, verbose_name="facture", on_delete=models.PROTECT, related_name="payments"
    )
    amount = _money("montant")
    mode = models.CharField("mode", max_length=8, choices=PaymentMode.choices)
    paid_on = models.DateField("date")
    received_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        verbose_name="encaissé par",
        on_delete=models.PROTECT,
        related_name="+",
    )
    reference = models.CharField("référence", max_length=60, blank=True)

    class Meta:
        verbose_name = "paiement"
        ordering: ClassVar[list[str]] = ["paid_on", "created_at"]
        indexes: ClassVar[list[models.Index]] = [
            models.Index(fields=["paid_on"], name="payment_paid_on_idx"),
        ]
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.CheckConstraint(condition=Q(amount__gt=0), name="payment_amount_positive"),
            models.CheckConstraint(
                condition=Q(mode__in=PaymentMode.values), name="payment_mode_valid"
            ),
        ]

    def __str__(self) -> str:
        return f"Paiement {self.amount} MAD ({self.get_mode_display()})"


class CreditNote(BaseModel):
    """EF-49, RG-25: cancels all or part of an issued invoice, with a mandatory reason."""

    invoice = models.ForeignKey(
        Invoice, verbose_name="facture", on_delete=models.PROTECT, related_name="credit_notes"
    )
    number = models.CharField("numéro", max_length=13, unique=True)
    amount = _money("montant")
    reason = models.CharField("motif", max_length=500)
    issued_at = models.DateTimeField("date")

    class Meta:
        verbose_name = "avoir"
        ordering: ClassVar[list[str]] = ["issued_at"]
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.CheckConstraint(
                condition=Q(number__regex=CREDIT_NOTE_NUMBER_PATTERN),
                name="creditnote_number_format",
            ),
            models.CheckConstraint(condition=Q(amount__gt=0), name="creditnote_amount_positive"),
            models.CheckConstraint(condition=~Q(reason=""), name="creditnote_reason_required"),
        ]

    def __str__(self) -> str:
        return self.number


class Refund(BaseModel):
    """RG-25: what was paid above the invoice's new total after a credit note, given back."""

    invoice = models.ForeignKey(
        Invoice, verbose_name="facture", on_delete=models.PROTECT, related_name="refunds"
    )
    credit_note = models.OneToOneField(
        CreditNote, verbose_name="avoir", on_delete=models.PROTECT, related_name="refund"
    )
    amount = _money("montant")
    mode = models.CharField("mode", max_length=8, choices=PaymentMode.choices)
    refunded_on = models.DateField("date")
    refunded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        verbose_name="remboursé par",
        on_delete=models.PROTECT,
        related_name="+",
    )

    class Meta:
        verbose_name = "remboursement"
        ordering: ClassVar[list[str]] = ["refunded_on", "created_at"]
        indexes: ClassVar[list[models.Index]] = [
            models.Index(fields=["refunded_on"], name="refund_refunded_on_idx"),
        ]
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.CheckConstraint(condition=Q(amount__gt=0), name="refund_amount_positive"),
            models.CheckConstraint(
                condition=Q(mode__in=PaymentMode.values), name="refund_mode_valid"
            ),
        ]

    def __str__(self) -> str:
        return f"Remboursement {self.amount} MAD"
