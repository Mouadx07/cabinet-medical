"""Medical record lists (M-04, EF-19 → EF-21, cahier §11 Antécédent, Allergie, Traitement).

Every field of these models is clinical (D-11): registered in `common.clinical`, hidden from
every role but the doctor (RG-30). Nothing is ever deleted (RG-27): an entry entered by mistake
is archived, and stays in the exported record.
"""

from django.db import models
from django.db.models import F, Q

from common.models import BaseModel


class AntecedentType(models.TextChoices):
    """EF-19: structured lists — medical, surgical, family, lifestyle."""

    MEDICAL = "medical", "Médical"
    SURGICAL = "surgical", "Chirurgical"
    FAMILY = "family", "Familial"
    HABIT = "habit", "Habitude de vie"


class AllergyType(models.TextChoices):
    DRUG = "drug", "Médicamenteuse"
    FOOD = "food", "Alimentaire"
    ENVIRONMENT = "environment", "Environnementale"
    OTHER = "other", "Autre"


class AllergySeverity(models.TextChoices):
    MILD = "mild", "Légère"
    MODERATE = "moderate", "Modérée"
    SEVERE = "severe", "Sévère"


class RecordEntry(BaseModel):
    """One line of a patient's medical record; archived instead of deleted (RG-27)."""

    patient = models.ForeignKey(
        "patients.Patient",
        verbose_name="patient",
        on_delete=models.PROTECT,
        # A visible reverse relation: the merge (EF-16) moves every relation it can see.
        related_name="%(class)s_set",
    )
    is_archived = models.BooleanField("archivé", default=False)

    class Meta:
        abstract = True


class Antecedent(RecordEntry):
    type = models.CharField("type", max_length=8, choices=AntecedentType.choices)
    label = models.CharField("libellé", max_length=200)
    date = models.DateField("date", null=True, blank=True)
    remark = models.TextField("remarque", max_length=1000, blank=True)

    class Meta:
        verbose_name = "antécédent"
        ordering = ["type", "-date", "label"]
        indexes = [models.Index(fields=["patient", "is_archived"], name="antecedent_patient_idx")]
        constraints = [
            models.CheckConstraint(
                condition=Q(type__in=AntecedentType.values), name="antecedent_type_valid"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.get_type_display()} — {self.pk}"


class Allergy(RecordEntry):
    """EF-20; `substance` and `dci_or_class` feed the prescription alert (RG-18, T-37)."""

    substance = models.CharField("substance", max_length=120)
    dci_or_class = models.CharField("DCI ou classe", max_length=120, blank=True)
    type = models.CharField("type", max_length=11, choices=AllergyType.choices)
    reaction = models.CharField("réaction", max_length=200, blank=True)
    severity = models.CharField("sévérité", max_length=8, choices=AllergySeverity.choices)

    class Meta:
        verbose_name = "allergie"
        ordering = ["substance"]
        indexes = [models.Index(fields=["patient", "is_archived"], name="allergy_patient_idx")]
        constraints = [
            models.CheckConstraint(
                condition=Q(type__in=AllergyType.values), name="allergy_type_valid"
            ),
            models.CheckConstraint(
                condition=Q(severity__in=AllergySeverity.values), name="allergy_severity_valid"
            ),
        ]

    def __str__(self) -> str:
        return f"Allergie {self.pk}"


class CurrentTreatment(RecordEntry):
    """EF-21: entered by hand, or added by a validated prescription (T-37), one per line;
    cancelling the prescription archives them."""

    medication = models.CharField("médicament", max_length=200)
    dosage = models.CharField("posologie", max_length=200, blank=True)
    start_date = models.DateField("début")
    end_date = models.DateField("fin", null=True, blank=True)
    prescription_line = models.ForeignKey(
        "prescriptions.PrescriptionLine",
        verbose_name="ligne d’ordonnance",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="current_treatments",
    )

    class Meta:
        verbose_name = "traitement en cours"
        verbose_name_plural = "traitements en cours"
        ordering = ["-start_date", "medication"]
        indexes = [models.Index(fields=["patient", "is_archived"], name="treatment_patient_idx")]
        constraints = [
            models.CheckConstraint(
                condition=Q(end_date__isnull=True) | Q(end_date__gte=F("start_date")),
                name="treatment_end_after_start",
            ),
        ]

    def __str__(self) -> str:
        return f"Traitement {self.pk}"
