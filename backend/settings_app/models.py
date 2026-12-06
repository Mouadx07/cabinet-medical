"""Clinic settings (M-12): header, opening hours, closures, appointment types, act catalog and
doctor profiles (EF-45, EF-60 → EF-62, RG-09, D-09, cahier §11).

Images (logo, signature, stamp) are kept in the database with their media type: they are
small, never public, and are part of every database backup.
"""

from decimal import Decimal

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import F, Q

from common.models import BaseModel
from common.validators import validate_moroccan_phone

IMAGE_TYPES = ("image/png", "image/jpeg")


class Weekday(models.IntegerChoices):
    MONDAY = 0, "Lundi"
    TUESDAY = 1, "Mardi"
    WEDNESDAY = 2, "Mercredi"
    THURSDAY = 3, "Jeudi"
    FRIDAY = 4, "Vendredi"
    SATURDAY = 5, "Samedi"
    SUNDAY = 6, "Dimanche"


class ClinicSettings(BaseModel):
    """The single row of clinic settings (§11 « Une seule ligne »), the header of documents
    (EF-62)."""

    singleton = models.BooleanField(default=True, editable=False)
    name = models.CharField(max_length=150)
    address = models.CharField(max_length=255, blank=True)
    phone = models.CharField(max_length=13, blank=True, validators=[validate_moroccan_phone])
    document_mentions = models.TextField(blank=True, max_length=1000)
    logo = models.BinaryField(null=True, blank=True, editable=False)
    logo_type = models.CharField(max_length=20, blank=True, editable=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["singleton"], name="clinic_settings_single_row"),
            models.CheckConstraint(
                condition=Q(singleton=True), name="clinic_settings_singleton_true"
            ),
        ]

    def __str__(self) -> str:
        return self.name


class OpeningHours(BaseModel):
    """Opening hours and break of one weekday (EF-60). A closed day has no hours."""

    weekday = models.PositiveSmallIntegerField(choices=Weekday.choices, unique=True)
    is_open = models.BooleanField(default=False)
    start = models.TimeField(null=True, blank=True)
    end = models.TimeField(null=True, blank=True)
    break_start = models.TimeField(null=True, blank=True)
    break_end = models.TimeField(null=True, blank=True)

    class Meta:
        ordering = ["weekday"]
        constraints = [
            models.CheckConstraint(condition=Q(weekday__lte=6), name="opening_hours_weekday_range"),
            # §11 « Fin > début »; a closed day carries no hours at all.
            models.CheckConstraint(
                condition=(
                    Q(is_open=True, start__isnull=False, end__isnull=False, end__gt=F("start"))
                    | Q(
                        is_open=False,
                        start__isnull=True,
                        end__isnull=True,
                        break_start__isnull=True,
                        break_end__isnull=True,
                    )
                ),
                name="opening_hours_end_after_start",
            ),
            models.CheckConstraint(
                condition=(
                    Q(break_start__isnull=True, break_end__isnull=True)
                    | Q(
                        break_start__isnull=False,
                        break_end__isnull=False,
                        break_end__gt=F("break_start"),
                        break_start__gt=F("start"),
                        break_end__lt=F("end"),
                    )
                ),
                name="opening_hours_break_inside_hours",
            ),
        ]

    def __str__(self) -> str:
        return self.get_weekday_display()


class ClosureKind(models.TextChoices):
    HOLIDAY = "holiday", "Jour férié"
    CLOSURE = "closure", "Fermeture du cabinet"
    LEAVE = "leave", "Congé d’un médecin"


class Closure(BaseModel):
    """Days without appointments (§11 Fermeture, EF-60): for the whole clinic when `doctor` is
    empty, otherwise for that doctor only. Dates are inclusive, in Africa/Casablanca.
    A closure is cancelled (`is_active=False`), never deleted (RG-27)."""

    kind = models.CharField(max_length=10, choices=ClosureKind.choices)
    start_date = models.DateField()
    end_date = models.DateField()
    reason = models.CharField(max_length=150)
    doctor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="closures",
    )
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["start_date", "end_date"]
        indexes = [models.Index(fields=["start_date", "end_date"], name="closure_dates_idx")]
        constraints = [
            models.CheckConstraint(
                condition=Q(end_date__gte=F("start_date")), name="closure_end_not_before_start"
            ),
            # EF-60 « congés par médecin »: a leave always names its doctor. Other kinds may
            # name one too; no doctor means the whole clinic (§11).
            models.CheckConstraint(
                condition=~Q(kind=ClosureKind.LEAVE) | Q(doctor__isnull=False),
                name="closure_leave_has_doctor",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.reason} ({self.start_date} → {self.end_date})"


class Act(BaseModel):
    """One act of the catalog (EF-45, §11 Acte). A used act is deactivated, never deleted."""

    code = models.CharField(max_length=20, unique=True)
    label = models.CharField(max_length=150)
    price = models.DecimalField(max_digits=10, decimal_places=2)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["code"]
        constraints = [
            models.CheckConstraint(condition=Q(price__gte=Decimal("0")), name="act_price_gte_0")
        ]

    def __str__(self) -> str:
        return f"{self.code} — {self.label}"


RATE_RANGE = [MinValueValidator(Decimal("0")), MaxValueValidator(Decimal("100"))]


class ReimbursementRule(BaseModel):
    """How an organism reimburses an act (EF-64, M-14, §11 Règle de remboursement, D-60).

    The simulation reimburses `rate` % (or `ald_rate` % for an ALD patient) of the act's price,
    capped at `base` (the reference tariff), per unit. Default rules are flagged `to_verify`
    (« À vérifier auprès de l’ANAM ») until the Responsable has checked them. A rule is
    deactivated, never deleted. Nothing here is clinical (D-11).
    """

    act = models.ForeignKey(Act, on_delete=models.PROTECT, related_name="reimbursement_rules")
    organism = models.CharField(max_length=16)
    base = models.DecimalField(max_digits=10, decimal_places=2)
    rate = models.DecimalField(max_digits=5, decimal_places=2, validators=RATE_RANGE)
    ald_rate = models.DecimalField(max_digits=5, decimal_places=2, validators=RATE_RANGE)
    to_verify = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["act__code", "organism"]
        constraints = [
            models.UniqueConstraint(fields=["act", "organism"], name="rule_act_organism_uniq"),
            models.CheckConstraint(
                condition=Q(organism__in=["CNSS", "CNOPS", "AMO_TADAMON", "OTHER"]),
                name="rule_organism_valid",
            ),
            models.CheckConstraint(condition=Q(base__gte=Decimal("0")), name="rule_base_gte_0"),
            models.CheckConstraint(
                condition=Q(rate__gte=Decimal("0"))
                & Q(rate__lte=Decimal("100"))
                & Q(ald_rate__gte=Decimal("0"))
                & Q(ald_rate__lte=Decimal("100")),
                name="rule_rates_range",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.organism} — {self.act_id}"


class AppointmentColor(models.TextChoices):
    """Colour of an appointment type: one of the tile tones of docs/ui-identity.md (D-42),
    rendered with design tokens, never a hex value."""

    TEAL = "teal", "Sarcelle"
    CORAL = "coral", "Corail"
    INDIGO = "indigo", "Indigo"
    AMBER = "amber", "Ambre"
    GREEN = "green", "Vert"
    SLATE = "slate", "Ardoise"


MIN_DURATION = 5
MAX_DURATION = 120


class AppointmentType(BaseModel):
    """Appointment type with its default duration (EF-61, §11: 5 to 120 min)."""

    label = models.CharField(max_length=80, unique=True)
    default_duration = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(MIN_DURATION), MaxValueValidator(MAX_DURATION)]
    )
    color = models.CharField(
        max_length=10, choices=AppointmentColor.choices, default=AppointmentColor.TEAL
    )
    default_act = models.ForeignKey(
        Act, null=True, blank=True, on_delete=models.PROTECT, related_name="appointment_types"
    )
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["label"]
        constraints = [
            models.CheckConstraint(
                condition=Q(default_duration__gte=MIN_DURATION)
                & Q(default_duration__lte=MAX_DURATION),
                name="appointment_type_duration_5_120",
            ),
        ]

    def __str__(self) -> str:
        return self.label


class DoctorProfile(BaseModel):
    """INPE, signature and stamp of one doctor (D-09, EF-62), managed by the Responsable."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="doctor_profile"
    )
    inpe = models.CharField(max_length=20, blank=True)
    signature = models.BinaryField(null=True, blank=True, editable=False)
    signature_type = models.CharField(max_length=20, blank=True, editable=False)
    stamp = models.BinaryField(null=True, blank=True, editable=False)
    stamp_type = models.CharField(max_length=20, blank=True, editable=False)

    def __str__(self) -> str:
        return f"Profil de {self.user}"
