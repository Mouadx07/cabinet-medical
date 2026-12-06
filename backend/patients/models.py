"""Patient file (cahier §11, EF-12 → EF-18, RG-05 → RG-07, RG-27, D-11).

No clinical field lives here (D-11): antecedents, allergies and treatments are in `records`.
Coverage organism, registration number and the ALD flag are administrative (D-11).
"""

from django.contrib.postgres.indexes import GinIndex
from django.db import models
from django.db.models import F, Q

from common.models import BaseModel
from common.validators import validate_cin, validate_moroccan_phone
from patients.validators import validate_birth_date


class Sex(models.TextChoices):
    MALE = "M", "Homme"
    FEMALE = "F", "Femme"


class CoverageOrganism(models.TextChoices):
    NONE = "NONE", "Aucune couverture"
    CNSS = "CNSS", "CNSS"
    CNOPS = "CNOPS", "CNOPS"
    AMO_TADAMON = "AMO_TADAMON", "AMO Tadamon"
    OTHER = "OTHER", "Assurance privée"  # EF-63, D-60: the code stays OTHER


class PatientStatus(models.TextChoices):
    ACTIVE = "active", "Actif"
    ARCHIVED = "archived", "Archivé"  # EF-17: hidden from the default search, restorable
    MERGED = "merged", "Fusionné"  # EF-16: kept, read only, points to `merged_into`


class Patient(BaseModel):
    file_number = models.CharField("n° de dossier", max_length=12, unique=True, editable=False)
    last_name = models.CharField("nom", max_length=100)
    first_name = models.CharField("prénom", max_length=100)
    sex = models.CharField("sexe", max_length=1, choices=Sex.choices)
    birth_date = models.DateField("date de naissance", validators=[validate_birth_date])
    cin = models.CharField(
        "CIN", max_length=8, null=True, blank=True, unique=True, validators=[validate_cin]
    )
    phone = models.CharField("téléphone", max_length=13, validators=[validate_moroccan_phone])
    email = models.EmailField("e-mail", max_length=254, blank=True)
    address = models.CharField("adresse", max_length=255, blank=True)
    city = models.CharField("ville", max_length=100, blank=True)
    emergency_contact_name = models.CharField("contact d’urgence", max_length=150, blank=True)
    emergency_contact_phone = models.CharField(
        "téléphone du contact d’urgence",
        max_length=13,
        blank=True,
        validators=[validate_moroccan_phone],
    )
    coverage_organism = models.CharField(
        "organisme", max_length=16, choices=CoverageOrganism.choices, default=CoverageOrganism.NONE
    )
    registration_number = models.CharField("n° d’immatriculation", max_length=30, blank=True)
    is_ald = models.BooleanField("ALD", default=False)
    reminder_consent = models.BooleanField("consentement aux rappels", default=False)
    status = models.CharField(
        "statut", max_length=8, choices=PatientStatus.choices, default=PatientStatus.ACTIVE
    )
    merged_into = models.ForeignKey(
        "self",
        verbose_name="fusionné dans",
        null=True,
        blank=True,
        editable=False,
        on_delete=models.PROTECT,
        related_name="merged_sources",
    )
    # Filled by the database trigger `patients_patient_search_text` (migration 0002):
    # lower(unaccent(names, file number, CIN, phone in both forms)). Searched with LIKE through
    # the trigram index (EF-14). Never written by Python.
    search_text = models.TextField(editable=False, default="")

    class Meta:
        ordering = ["last_name", "first_name", "file_number"]
        indexes = [
            models.Index(fields=["birth_date"], name="patient_birth_date_idx"),
            # The list order (EF-17, active files by default): the page is read off this index
            # (T-58, ENF-11), no sort of the whole table.
            models.Index(
                fields=["status", "last_name", "first_name", "file_number"],
                name="patient_status_sort_idx",
            ),
            GinIndex(
                fields=["search_text"], name="patient_search_trgm_idx", opclasses=["gin_trgm_ops"]
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=(
                    Q(status=PatientStatus.MERGED, merged_into__isnull=False)
                    | (~Q(status=PatientStatus.MERGED) & Q(merged_into__isnull=True))
                ),
                name="patient_merged_into_iff_merged",
            ),
            models.CheckConstraint(
                condition=~Q(merged_into=F("id")), name="patient_not_merged_into_itself"
            ),
            models.CheckConstraint(
                condition=Q(cin__isnull=True) | ~Q(cin=""), name="patient_cin_null_not_blank"
            ),
            # EF-16 / RG-05: the CIN of a merged file moves to the kept one.
            models.CheckConstraint(
                condition=~Q(status=PatientStatus.MERGED) | Q(cin__isnull=True),
                name="patient_merged_has_no_cin",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.file_number} {self.last_name} {self.first_name}"

    @property
    def is_editable(self) -> bool:
        return self.status == PatientStatus.ACTIVE
