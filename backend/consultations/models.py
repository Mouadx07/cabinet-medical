"""Consultations and amendments (M-06: EF-33 → EF-37, RG-14 → RG-16, cahier §11).

- A consultation starts from the waiting room (an appointment « En consultation ») or from the
  record without an appointment (EF-33). An appointment gives at most one consultation (RG-14):
  a one-to-one link, unique in the database.
- Vitals are typed fields with the RG-15 ranges as CHECK constraints (systolic > diastolic when
  both are measured). BMI is computed by the server, never taken from the client (EF-34).
- A draft belongs to its author doctor (§3.2 « Auteur »). Once finalized it is immutable
  (RG-16): corrections are amendments, appended below the original.

Every field is clinical (D-11): registered in `common.clinical`, hidden from non-doctors.
"""

from decimal import Decimal
from typing import ClassVar

from django.conf import settings
from django.db import models
from django.db.models import F, Q
from django.utils import timezone

from common.models import BaseModel


class ConsultationStatus(models.TextChoices):
    DRAFT = "draft", "Brouillon"
    FINALIZED = "finalized", "Finalisée"


# RG-15: accepted ranges, bounds included. One place, read by the CHECK constraints, the
# serializer validation and the tests.
VITAL_RANGES: dict[str, tuple[Decimal, Decimal]] = {
    "systolic": (Decimal(50), Decimal(260)),  # mmHg
    "diastolic": (Decimal(30), Decimal(160)),  # mmHg
    "heart_rate": (Decimal(20), Decimal(250)),  # bpm
    "temperature": (Decimal(32), Decimal(43)),  # °C
    "weight": (Decimal("0.5"), Decimal(350)),  # kg
    "height": (Decimal(30), Decimal(250)),  # cm
    "spo2": (Decimal(50), Decimal(100)),  # %
    "glycemia": (Decimal("0.2"), Decimal(6)),  # g/L
}

# Text sections of the note; `ai_sections` names the ones accepted from an AI draft (RG-19).
TEXT_SECTIONS = ("visit_reason", "anamnesis", "examination", "diagnosis", "plan")


def _range_check(field: str) -> models.CheckConstraint:
    low, high = VITAL_RANGES[field]
    return models.CheckConstraint(
        condition=Q(**{f"{field}__isnull": True}) | Q(**{f"{field}__range": (low, high)}),
        name=f"consultation_{field}_range",
    )


class Consultation(BaseModel):
    permission_owner_field: ClassVar[str] = "doctor"  # §3.2 « Auteur »

    patient = models.ForeignKey(
        "patients.Patient",
        verbose_name="patient",
        on_delete=models.PROTECT,
        related_name="consultations",  # visible: the merge (EF-16) moves it
    )
    doctor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        verbose_name="médecin",
        on_delete=models.PROTECT,
        related_name="+",
    )
    appointment = models.OneToOneField(
        "scheduling.Appointment",
        verbose_name="rendez-vous",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="consultation",
    )
    date = models.DateTimeField("date", default=timezone.now)
    status = models.CharField(
        "statut", max_length=9, choices=ConsultationStatus.choices, default=ConsultationStatus.DRAFT
    )
    finalized_at = models.DateTimeField("finalisée à", null=True, blank=True)

    visit_reason = models.TextField("motif", blank=True)
    anamnesis = models.TextField("anamnèse", blank=True)
    examination = models.TextField("examen", blank=True)
    diagnosis = models.TextField("diagnostic", blank=True)
    icd10_code = models.CharField("code CIM-10", max_length=10, blank=True)
    plan = models.TextField("conduite à tenir", blank=True)

    systolic = models.PositiveSmallIntegerField("TA systolique (mmHg)", null=True, blank=True)
    diastolic = models.PositiveSmallIntegerField("TA diastolique (mmHg)", null=True, blank=True)
    heart_rate = models.PositiveSmallIntegerField("FC (bpm)", null=True, blank=True)
    temperature = models.DecimalField(
        "température (°C)", max_digits=3, decimal_places=1, null=True, blank=True
    )
    weight = models.DecimalField(
        "poids (kg)", max_digits=5, decimal_places=2, null=True, blank=True
    )
    height = models.DecimalField(
        "taille (cm)", max_digits=4, decimal_places=1, null=True, blank=True
    )
    bmi = models.DecimalField("IMC", max_digits=6, decimal_places=2, null=True, blank=True)
    spo2 = models.PositiveSmallIntegerField("SpO2 (%)", null=True, blank=True)
    glycemia = models.DecimalField(
        "glycémie (g/L)", max_digits=4, decimal_places=2, null=True, blank=True
    )

    ai_sections = models.JSONField("sections issues de l’IA", default=list, blank=True)

    class Meta:
        verbose_name = "consultation"
        ordering: ClassVar[list[str]] = ["-date"]
        indexes: ClassVar[list[models.Index]] = [
            models.Index(fields=["patient", "-date"], name="consultation_patient_idx"),
            models.Index(fields=["doctor", "status"], name="consultation_doctor_idx"),
            # The list order (EF-15): newest first, read off the index (T-58, ENF-11).
            models.Index(fields=["-date", "-created_at"], name="consultation_date_idx"),
        ]
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.CheckConstraint(
                condition=Q(status__in=ConsultationStatus.values), name="consultation_status_valid"
            ),
            models.CheckConstraint(
                condition=(Q(status=ConsultationStatus.FINALIZED) & Q(finalized_at__isnull=False))
                | (Q(status=ConsultationStatus.DRAFT) & Q(finalized_at__isnull=True)),
                name="consultation_finalized_at_iff_finalized",
            ),
            *(_range_check(field) for field in VITAL_RANGES),
            models.CheckConstraint(
                condition=Q(systolic__isnull=True)
                | Q(diastolic__isnull=True)
                | Q(systolic__gt=F("diastolic")),
                name="consultation_systolic_above_diastolic",
            ),
        ]

    def __str__(self) -> str:
        return f"Consultation {self.pk}"

    @property
    def is_finalized(self) -> bool:
        return self.status == ConsultationStatus.FINALIZED


class Amendment(BaseModel):
    """Avenant (RG-16, cahier §11): text, motive (« motif »), author, date, shown below the
    original.

    Append-only: a database trigger refuses UPDATE and DELETE (migration 0002). It targets a
    consultation only: avenants on prescriptions (T-37) and on certificates and letters (T-38,
    D-53) are deferred.
    """

    consultation = models.ForeignKey(
        Consultation,
        verbose_name="consultation",
        on_delete=models.PROTECT,
        related_name="amendments",
    )
    text = models.TextField("texte")
    motive = models.CharField("motif", max_length=300)
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        verbose_name="auteur",
        on_delete=models.PROTECT,
        related_name="+",
    )

    class Meta:
        verbose_name = "avenant"
        ordering: ClassVar[list[str]] = ["created_at", "id"]

    def __str__(self) -> str:
        return f"Avenant {self.pk}"
