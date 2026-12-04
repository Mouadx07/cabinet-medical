"""Patient documents (cahier §11 « Document »). T-29: medical attachments (EF-24).

The file itself is kept in PostgreSQL (`content`), never on a path served by nginx: it is
outside the web root, read only through the signed, doctor-only download (EF-24), and part of
every database backup — like the header images of the settings app. Lists defer `content`.
T-38 adds the generated documents (EF-42): medical certificates (aptitude, sick leave) and
referral letters, issued in a consultation by its doctor. Each is numbered (`CRT-AAAA-NNNNN`
for certificates, `LET-AAAA-NNNNN` for letters, D-53) and its PDF is rendered once, at issue,
into `content`: an issued document is frozen (RG-16), later header changes never alter it.
"""

from django.conf import settings
from django.db import models
from django.db.models import Q

from common.models import BaseModel

MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024  # EF-24: 10 Mo


class DocumentType(models.TextChoices):
    ATTACHMENT = "attachment", "Pièce jointe"
    CERTIFICATE_APTITUDE = "certificate_aptitude", "Certificat médical d’aptitude"
    CERTIFICATE_SICK_LEAVE = "certificate_sick_leave", "Certificat d’arrêt de travail"
    REFERRAL_LETTER = "referral_letter", "Lettre d’orientation"


GENERATED_TYPES = (
    DocumentType.CERTIFICATE_APTITUDE,
    DocumentType.CERTIFICATE_SICK_LEAVE,
    DocumentType.REFERRAL_LETTER,
)
NUMBER_PATTERN = r"^(CRT|LET)-[0-9]{4}-[0-9]{5}$"  # D-53
LEAVE_DAYS_MAX = 365


class DocumentStatus(models.TextChoices):
    ACTIVE = "active", "Actif"
    ARCHIVED = "archived", "Archivé"  # RG-27: never deleted


class AttachmentMediaType(models.TextChoices):
    PDF = "application/pdf", "PDF"
    JPEG = "image/jpeg", "JPEG"
    PNG = "image/png", "PNG"


class Document(BaseModel):
    patient = models.ForeignKey(
        "patients.Patient",
        verbose_name="patient",
        on_delete=models.PROTECT,
        related_name="documents",  # visible: the merge moves documents (EF-16)
    )
    consultation = models.ForeignKey(
        "consultations.Consultation",
        verbose_name="consultation",
        on_delete=models.PROTECT,
        related_name="documents",
        null=True,
        blank=True,
    )  # EF-43: a generated document belongs to one consultation of its patient
    type = models.CharField("type", max_length=25, choices=DocumentType.choices)
    title = models.CharField("titre", max_length=150)
    file_name = models.CharField("nom du fichier", max_length=150)
    media_type = models.CharField(
        "type de fichier", max_length=15, choices=AttachmentMediaType.choices
    )
    size = models.PositiveIntegerField("taille (octets)")
    sha256 = models.CharField("empreinte SHA-256", max_length=64)
    content = models.BinaryField("fichier", editable=False)
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL, verbose_name="auteur", on_delete=models.PROTECT, related_name="+"
    )
    status = models.CharField(
        "statut", max_length=8, choices=DocumentStatus.choices, default=DocumentStatus.ACTIVE
    )
    # Generated documents only (EF-42). Clinical, doctor only (D-11).
    number = models.CharField("numéro", max_length=14, null=True, blank=True, unique=True)
    body = models.TextField("texte", blank=True, max_length=2000)
    purpose = models.CharField("objet de l’aptitude", max_length=150, blank=True)
    recipient = models.CharField("destinataire", max_length=150, blank=True)
    leave_start = models.DateField("début de l’arrêt", null=True, blank=True)
    leave_days = models.PositiveSmallIntegerField("jours d’arrêt", null=True, blank=True)

    class Meta:
        verbose_name = "document"
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["patient", "status"], name="document_patient_idx")]
        constraints = [
            models.CheckConstraint(
                condition=Q(size__gt=0) & Q(size__lte=MAX_ATTACHMENT_BYTES),
                name="document_size_valid",
            ),
            models.CheckConstraint(
                condition=Q(media_type__in=AttachmentMediaType.values),
                name="document_media_type_valid",
            ),
            models.CheckConstraint(
                condition=Q(type__in=DocumentType.values), name="document_type_valid"
            ),
            # An attachment has no consultation and no number; a generated document has both,
            # a valid number, and is a PDF (EF-42, EF-43, D-53).
            models.CheckConstraint(
                condition=(
                    Q(type=DocumentType.ATTACHMENT)
                    & Q(consultation__isnull=True)
                    & Q(number__isnull=True)
                )
                | (
                    Q(type__in=GENERATED_TYPES)
                    & Q(consultation__isnull=False)
                    & Q(number__regex=NUMBER_PATTERN)
                    & Q(media_type=AttachmentMediaType.PDF)
                ),
                name="document_generated_fields",
            ),
            # A sick-leave certificate states its start and its number of days; no other does.
            models.CheckConstraint(
                condition=(
                    Q(type=DocumentType.CERTIFICATE_SICK_LEAVE)
                    & Q(leave_start__isnull=False)
                    & Q(leave_days__gte=1)
                    & Q(leave_days__lte=LEAVE_DAYS_MAX)
                )
                | (
                    ~Q(type=DocumentType.CERTIFICATE_SICK_LEAVE)
                    & Q(leave_start__isnull=True)
                    & Q(leave_days__isnull=True)
                ),
                name="document_sick_leave_fields",
            ),
        ]

    def __str__(self) -> str:
        return self.number or f"Document {self.pk}"

    @property
    def is_generated(self) -> bool:
        return self.type in GENERATED_TYPES
