"""Prescriptions (M-07: EF-39, EF-40, EF-44, RG-17, RG-18, cahier §11 Médicament, Ordonnance,
Ligne d’ordonnance).

- The medication catalog is demonstration reference data (`prescriptions.catalog`, ~50 common
  generics with DCI and therapeutic class), read by the allergy check (RG-18).
- A prescription belongs to a consultation; its author is the consultation's doctor (RG-17).
  Draft → validated (numbered `ORD-AAAA-NNNNN`, immutable) or cancelled (kept, with its reason,
  shown struck through). A draft can be cancelled too: nothing is ever deleted (RG-27).
- Per-doctor favorite templates (EF-39) are archived, never deleted.

Every clinical field is registered in `common.clinical` (D-11), hidden from non-doctors.
"""

from typing import ClassVar

from django.conf import settings
from django.db import models
from django.db.models import Q

from common.models import BaseModel

NUMBER_PATTERN = r"^ORD-[0-9]{4}-[0-9]{5}$"
MAX_DURATION_DAYS = 365


class Medication(BaseModel):
    """One catalog entry (cahier §11 Médicament: nom commercial, DCI, classe, forme, dosage)."""

    brand_name = models.CharField("nom commercial", max_length=120, blank=True)
    dci = models.CharField("DCI", max_length=120)
    therapeutic_class = models.CharField("classe", max_length=120)
    form = models.CharField("forme", max_length=60)
    strength = models.CharField("dosage", max_length=60)
    is_active = models.BooleanField("actif", default=True)

    class Meta:
        verbose_name = "médicament"
        ordering: ClassVar[list[str]] = ["dci", "strength", "form"]
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.UniqueConstraint(
                fields=["dci", "form", "strength"], name="medication_dci_form_strength_uniq"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.dci} {self.strength}, {self.form}"


class PrescriptionStatus(models.TextChoices):
    DRAFT = "draft", "Brouillon"
    VALIDATED = "validated", "Validée"
    CANCELLED = "cancelled", "Annulée"


class LineContent(BaseModel):
    """EF-39: medication (catalog or free text), dosage, form, posology, duration, quantity."""

    position = models.PositiveSmallIntegerField("position")
    medication = models.ForeignKey(
        Medication,
        verbose_name="médicament",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
    )
    label = models.CharField("libellé libre", max_length=200, blank=True)
    dosage = models.CharField("dosage", max_length=60, blank=True)
    form = models.CharField("forme", max_length=60, blank=True)
    posology = models.CharField("posologie", max_length=300)
    duration_days = models.PositiveSmallIntegerField("durée (jours)", null=True, blank=True)
    quantity = models.PositiveSmallIntegerField("quantité", default=1)

    class Meta:
        abstract = True
        ordering: ClassVar[list[str]] = ["position"]
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.CheckConstraint(
                condition=Q(medication__isnull=False) | ~Q(label=""),
                name="%(class)s_medication_or_label",
            ),
            models.CheckConstraint(condition=Q(quantity__gte=1), name="%(class)s_quantity_min"),
            models.CheckConstraint(
                condition=Q(duration_days__isnull=True)
                | Q(duration_days__range=(1, MAX_DURATION_DAYS)),
                name="%(class)s_duration_range",
            ),
        ]

    @property
    def display_name(self) -> str:
        """The medication as printed: catalog DCI with dosage and form, or the free label."""
        if self.medication is not None:
            parts = [self.medication.dci, self.dosage or self.medication.strength]
            return " ".join(part for part in parts if part)
        return self.label


class Prescription(BaseModel):
    permission_owner_field: ClassVar[str] = "doctor"  # §3.2 « Auteur »

    consultation = models.ForeignKey(
        "consultations.Consultation",
        verbose_name="consultation",
        on_delete=models.PROTECT,
        related_name="prescriptions",
    )
    doctor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        verbose_name="médecin",
        on_delete=models.PROTECT,
        related_name="+",
    )
    status = models.CharField(
        "statut", max_length=9, choices=PrescriptionStatus.choices, default=PrescriptionStatus.DRAFT
    )
    number = models.CharField("numéro", max_length=14, null=True, blank=True, unique=True)
    validated_at = models.DateTimeField("validée à", null=True, blank=True)
    cancelled_at = models.DateTimeField("annulée à", null=True, blank=True)
    cancel_reason = models.CharField("motif d’annulation", max_length=300, blank=True)
    renewed_from = models.ForeignKey(
        "self",
        verbose_name="renouvelle",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="renewals",
    )

    class Meta:
        verbose_name = "ordonnance"
        ordering: ClassVar[list[str]] = ["-created_at"]
        indexes: ClassVar[list[models.Index]] = [
            models.Index(fields=["consultation", "-created_at"], name="prescription_consult_idx"),
            models.Index(fields=["doctor", "status"], name="prescription_doctor_idx"),
        ]
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.CheckConstraint(
                condition=Q(status__in=PrescriptionStatus.values), name="prescription_status_valid"
            ),
            models.CheckConstraint(
                condition=Q(number__isnull=True) | Q(number__regex=NUMBER_PATTERN),
                name="prescription_number_format",
            ),
            # RG-17: a number and a validation time go together, both set once validated.
            models.CheckConstraint(
                condition=(Q(number__isnull=True) & Q(validated_at__isnull=True))
                | (Q(number__isnull=False) & Q(validated_at__isnull=False)),
                name="prescription_number_iff_validated_at",
            ),
            models.CheckConstraint(
                condition=(
                    Q(status=PrescriptionStatus.DRAFT)
                    & Q(validated_at__isnull=True)
                    & Q(cancelled_at__isnull=True)
                )
                | (
                    Q(status=PrescriptionStatus.VALIDATED)
                    & Q(validated_at__isnull=False)
                    & Q(cancelled_at__isnull=True)
                )
                | (
                    Q(status=PrescriptionStatus.CANCELLED)
                    & Q(cancelled_at__isnull=False)
                    & ~Q(cancel_reason="")
                ),
                name="prescription_status_dates",
            ),
        ]

    def __str__(self) -> str:
        return self.number or f"Ordonnance {self.pk}"


class PrescriptionLine(LineContent):
    prescription = models.ForeignKey(
        Prescription, verbose_name="ordonnance", on_delete=models.PROTECT, related_name="lines"
    )
    # RG-18: why the doctor prescribes despite a matching allergy (≥ 10 characters). Clinical:
    # kept on the line (doctor only); the audit event records that it exists, not its text
    # (decision of 4 Dec 2026, DECISIONS D-52).
    override_justification = models.TextField(
        "justification de l’alerte allergie", max_length=1000, blank=True
    )

    class Meta(LineContent.Meta):
        verbose_name = "ligne d’ordonnance"
        constraints: ClassVar[list[models.BaseConstraint]] = [
            *LineContent.Meta.constraints,
            models.UniqueConstraint(
                fields=["prescription", "position"], name="prescriptionline_position_uniq"
            ),
        ]

    def __str__(self) -> str:
        return f"Ligne {self.position} de {self.prescription_id}"


class PrescriptionTemplate(BaseModel):
    """A doctor's favorite prescription (EF-39), reused when starting a new one."""

    permission_owner_field: ClassVar[str] = "doctor"

    doctor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        verbose_name="médecin",
        on_delete=models.PROTECT,
        related_name="+",
    )
    name = models.CharField("nom", max_length=100)
    is_archived = models.BooleanField("archivé", default=False)

    class Meta:
        verbose_name = "modèle d’ordonnance"
        ordering: ClassVar[list[str]] = ["name"]
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.UniqueConstraint(
                fields=["doctor", "name"],
                condition=Q(is_archived=False),
                name="prescriptiontemplate_doctor_name_uniq",
            ),
        ]

    def __str__(self) -> str:
        return self.name


class TemplateLine(LineContent):
    template = models.ForeignKey(
        PrescriptionTemplate,
        verbose_name="modèle",
        on_delete=models.PROTECT,
        related_name="lines",
    )

    class Meta(LineContent.Meta):
        verbose_name = "ligne de modèle"
        constraints: ClassVar[list[models.BaseConstraint]] = [
            *LineContent.Meta.constraints,
            models.UniqueConstraint(
                fields=["template", "position"], name="templateline_position_uniq"
            ),
        ]

    def __str__(self) -> str:
        return f"Ligne {self.position} du modèle {self.template_id}"
