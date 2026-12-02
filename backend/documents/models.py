"""Patient documents (cahier §11 « Document »). T-29: medical attachments (EF-24).

The file itself is kept in PostgreSQL (`content`), never on a path served by nginx: it is
outside the web root, read only through the signed, doctor-only download (EF-24), and part of
every database backup — like the header images of the settings app. Lists defer `content`.
T-38 adds the generated documents (certificates, letters) to the same table.
"""

from django.conf import settings
from django.db import models
from django.db.models import Q

from common.models import BaseModel

MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024  # EF-24: 10 Mo


class DocumentType(models.TextChoices):
    ATTACHMENT = "attachment", "Pièce jointe"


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
    type = models.CharField("type", max_length=10, choices=DocumentType.choices)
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
        ]

    def __str__(self) -> str:
        return f"Document {self.pk}"
