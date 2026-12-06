"""Billing API shapes (EF-45 → EF-51, RG-20 → RG-25, D-10, D-54).

Amounts are strings with two decimals (MAD). Every computed amount is read only: a client
may send `subtotal` or `total`, they are ignored (RG-20). The patient embedded in an invoice
carries only its id, file number, first and last name, for every role that sees invoices
(D-10: the Responsable sees nothing more). Invoice lines hold act labels, not clinical data
(D-11).
"""

from decimal import Decimal
from typing import Any

from rest_framework import serializers

from billing.models import (
    MAX_QUANTITY,
    CreditNote,
    DiscountType,
    Invoice,
    InvoiceLine,
    InvoiceStatus,
    Payment,
    PaymentMode,
    Refund,
)
from consultations.models import Consultation
from patients.models import Patient
from settings_app.models import Act


def _money(**kwargs: Any) -> serializers.DecimalField:
    return serializers.DecimalField(max_digits=10, decimal_places=2, **kwargs)


def _name(user: Any) -> str | None:
    return str(user.get_full_name() or user.email) if user is not None else None


class InvoicePatientSerializer(serializers.ModelSerializer):
    class Meta:
        model = Patient
        fields = ["id", "file_number", "first_name", "last_name"]
        read_only_fields = fields


class BillingActSerializer(serializers.ModelSerializer):
    class Meta:
        model = Act
        fields = ["id", "code", "label", "price"]
        read_only_fields = fields


class InvoiceLineSerializer(serializers.ModelSerializer):
    act_code = serializers.CharField(source="act.code", read_only=True)

    class Meta:
        model = InvoiceLine
        fields = ["id", "position", "act", "act_code", "label", "quantity", "unit_price", "amount"]
        read_only_fields = fields


class PaymentSerializer(serializers.ModelSerializer):
    received_by_name = serializers.SerializerMethodField()

    class Meta:
        model = Payment
        fields = [
            "id",
            "amount",
            "mode",
            "paid_on",
            "reference",
            "received_by",
            "received_by_name",
            "created_at",
        ]
        read_only_fields = fields

    def get_received_by_name(self, payment: Payment) -> str | None:
        return _name(payment.received_by)


class RefundSerializer(serializers.ModelSerializer):
    refunded_by_name = serializers.SerializerMethodField()

    class Meta:
        model = Refund
        fields = ["id", "amount", "mode", "refunded_on", "refunded_by", "refunded_by_name"]
        read_only_fields = fields

    def get_refunded_by_name(self, refund: Refund) -> str | None:
        return _name(refund.refunded_by)


class CreditNoteSerializer(serializers.ModelSerializer):
    refund = serializers.SerializerMethodField(help_text="Remboursement lié (RG-25), ou null")

    class Meta:
        model = CreditNote
        fields = ["id", "number", "amount", "reason", "issued_at", "created_by", "refund"]
        read_only_fields = fields

    def get_refund(self, note: CreditNote) -> dict[str, Any] | None:
        refund = getattr(note, "refund", None)
        return dict(RefundSerializer(refund).data) if refund is not None else None


class InvoiceSerializer(serializers.ModelSerializer):
    """An invoice with its lines, payments and credit notes (EF-46, EF-50)."""

    patient = InvoicePatientSerializer(read_only=True)
    status_label = serializers.CharField(source="get_status_display", read_only=True)
    lines = InvoiceLineSerializer(many=True, read_only=True)
    payments = PaymentSerializer(many=True, read_only=True)
    credit_notes = CreditNoteSerializer(many=True, read_only=True)

    class Meta:
        model = Invoice
        fields = [
            "id",
            "number",
            "status",
            "status_label",
            "patient",
            "consultation",
            "issued_at",
            "discount_type",
            "discount_value",
            "subtotal",
            "discount",
            "total",
            "credited",
            "paid",
            "remaining",
            "is_archived",
            "lines",
            "payments",
            "credit_notes",
            "created_at",
            "updated_at",
            "version",
        ]
        read_only_fields = fields


class InvoiceLineInputSerializer(serializers.Serializer):
    act = serializers.PrimaryKeyRelatedField(queryset=Act.objects.all())
    quantity = serializers.IntegerField(min_value=1, max_value=MAX_QUANTITY, default=1)


class InvoiceCreateSerializer(serializers.Serializer):
    patient = serializers.PrimaryKeyRelatedField(queryset=Patient.objects.all())
    consultation = serializers.PrimaryKeyRelatedField(
        queryset=Consultation.objects.all(), required=False, allow_null=True
    )
    lines = InvoiceLineInputSerializer(many=True, required=False, default=list)
    discount_type = serializers.ChoiceField(
        choices=DiscountType.choices, default=DiscountType.AMOUNT
    )
    discount_value = _money(min_value=0, default=Decimal("0.00"))


class InvoiceUpdateSerializer(serializers.Serializer):
    version = serializers.IntegerField(min_value=1)
    lines = InvoiceLineInputSerializer(many=True, required=False)
    discount_type = serializers.ChoiceField(choices=DiscountType.choices, required=False)
    discount_value = _money(min_value=0, required=False)


class InvoiceVersionSerializer(serializers.Serializer):
    version = serializers.IntegerField(min_value=1)


class PaymentCreateSerializer(serializers.Serializer):
    amount = _money(help_text="Strictement positif, au plus le reste à payer (RG-23)")
    mode = serializers.ChoiceField(choices=PaymentMode.choices)
    paid_on = serializers.DateField(
        required=False, help_text="Au plus tard aujourd’hui ; par défaut aujourd’hui"
    )
    reference = serializers.CharField(max_length=60, required=False, allow_blank=True)


class CreditNoteCreateSerializer(serializers.Serializer):
    amount = _money(help_text="Au plus le total moins les avoirs déjà émis (RG-25)")
    reason = serializers.CharField(max_length=500, allow_blank=True, trim_whitespace=True)
    refund_mode = serializers.ChoiceField(
        choices=PaymentMode.choices,
        required=False,
        allow_null=True,
        help_text="Obligatoire si les paiements reçus dépassent le nouveau total (RG-25)",
    )


class PatientBalanceSerializer(serializers.Serializer):
    patient = InvoicePatientSerializer(read_only=True)
    balance_due = _money(read_only=True, help_text="Reste à payer des factures émises")
    invoice_count = serializers.IntegerField(read_only=True)
    total_invoiced = _money(read_only=True, help_text="Σ des factures émises moins les avoirs")
    total_paid = _money(read_only=True, help_text="Σ des paiements moins les remboursements")


class InvoiceSummarySerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=InvoiceStatus.choices)
    status_label = serializers.CharField()
    count = serializers.IntegerField()
    total = _money(help_text="Σ des totaux des factures de ce statut")
    remaining = _money(help_text="Σ des restes à payer des factures de ce statut")


class CashClosingQuerySerializer(serializers.Serializer):
    date = serializers.DateField(
        required=False, help_text="Jour (AAAA-MM-JJ), aujourd’hui par défaut"
    )


class CashModeSerializer(serializers.Serializer):
    mode = serializers.ChoiceField(choices=PaymentMode.choices)
    mode_label = serializers.CharField(source="label")
    count = serializers.IntegerField()
    paid = _money()
    refunded = _money()
    net = _money()


class CashClosingSerializer(serializers.Serializer):
    date = serializers.DateField()
    modes = CashModeSerializer(many=True)
    payment_count = serializers.IntegerField()
    total_paid = _money()
    total_refunded = _money()
    net = _money()


# --- AMO simulation (EF-64, D-60) -------------------------------------------------------------


def _rate(**kwargs: Any) -> serializers.DecimalField:
    return serializers.DecimalField(max_digits=5, decimal_places=2, **kwargs)


class AmoSimulationLineSerializer(serializers.Serializer):
    position = serializers.IntegerField()
    act_code = serializers.CharField()
    label = serializers.CharField()  # type: ignore[assignment]  # the act's label, not Field.label
    quantity = serializers.IntegerField()
    amount = _money()
    base = _money(allow_null=True, help_text="Base de remboursement par unité ; null sans règle")
    rate = _rate(allow_null=True, help_text="Taux appliqué (taux ALD si le patient est en ALD)")
    reimbursed = _money(help_text="Part remboursée estimée de la ligne")
    rule_missing = serializers.BooleanField(
        help_text="Aucune règle active pour cet acte et cet organisme (ou patient sans couverture)"
    )
    to_verify = serializers.BooleanField(help_text="Règle « À vérifier auprès de l’ANAM »")


class AmoSimulationSerializer(serializers.Serializer):
    organism = serializers.CharField()
    organism_label = serializers.CharField()
    registration_number = serializers.CharField()
    is_ald = serializers.BooleanField()
    lines = AmoSimulationLineSerializer(many=True)
    net_total = _money(help_text="Total de la facture moins les avoirs")
    reimbursed = _money(help_text="Part remboursée estimée, au plus le total net")
    patient_part = _money(help_text="Part patient estimée")
    to_verify = serializers.BooleanField(help_text="Au moins une règle est à vérifier")
