"""Document API shapes: attachments (EF-24) and generated documents (EF-42). Every
descriptive field is clinical (RG-30, D-11)."""

from datetime import date, timedelta
from typing import Any, ClassVar

from django.core.files.uploadedfile import UploadedFile
from rest_framework import serializers

from common.serializers import RoleFilteredFieldsMixin
from documents.files import check_attachment
from documents.models import GENERATED_TYPES, LEAVE_DAYS_MAX, Document, DocumentType


class DocumentSerializer(RoleFilteredFieldsMixin, serializers.ModelSerializer):
    """A patient document, without its bytes (EF-24). Clinical: doctor only (RG-30)."""

    author_name = serializers.SerializerMethodField()

    class Meta:
        model = Document
        fields: ClassVar[list[str]] = [
            "id",
            "patient",
            "type",
            "title",
            "file_name",
            "media_type",
            "size",
            "status",
            "author",
            "author_name",
            "created_at",
            "version",
        ]
        read_only_fields = fields

    def get_author_name(self, document: Document) -> str:
        author = document.author
        return str(author.get_full_name() or author.email)


class AttachmentField(serializers.FileField):
    """Multipart file checked by `check_attachment`; its value is a `CheckedFile`."""

    def to_internal_value(self, data: Any) -> Any:
        upload: UploadedFile = super().to_internal_value(data)  # type: ignore[assignment]
        return check_attachment(upload)


class AttachmentUploadSerializer(serializers.Serializer):
    file = AttachmentField(
        help_text="PDF, JPG ou PNG, 10 Mo au plus ; le type réel est vérifié (EF-24)."
    )
    title = serializers.CharField(
        max_length=150, required=False, allow_blank=True, help_text="Par défaut : nom du fichier."
    )


class DownloadLinkSerializer(serializers.Serializer):
    url = serializers.CharField(read_only=True, help_text="Chemin relatif de l’API.")
    expires_at = serializers.DateTimeField(read_only=True)


# --- Generated documents (EF-42) -------------------------------------------------------------

REQUIRED = "Ce champ est obligatoire."


class GeneratedDocumentSerializer(RoleFilteredFieldsMixin, serializers.ModelSerializer):
    """An issued certificate or referral letter, without its PDF. Clinical: doctor only."""

    author_name = serializers.SerializerMethodField()
    leave_end = serializers.SerializerMethodField(
        help_text="Dernier jour de l’arrêt, inclus (arrêt de travail seulement)."
    )

    class Meta:
        model = Document
        fields: ClassVar[list[str]] = [
            "id",
            "patient",
            "consultation",
            "type",
            "title",
            "number",
            "purpose",
            "recipient",
            "body",
            "leave_start",
            "leave_days",
            "leave_end",
            "file_name",
            "size",
            "status",
            "author",
            "author_name",
            "created_at",
            "version",
        ]
        read_only_fields = fields

    def get_author_name(self, document: Document) -> str:
        author = document.author
        return str(author.get_full_name() or author.email)

    def get_leave_end(self, document: Document) -> date | None:
        if document.leave_start is None or document.leave_days is None:
            return None
        return document.leave_start + timedelta(days=document.leave_days - 1)


# Fields each type needs (EF-42); every other text or leave field is ignored.
TYPE_FIELDS: dict[str, tuple[str, ...]] = {
    DocumentType.CERTIFICATE_APTITUDE: ("purpose",),
    DocumentType.CERTIFICATE_SICK_LEAVE: ("leave_start", "leave_days"),
    DocumentType.REFERRAL_LETTER: ("recipient", "body"),
}
OPTIONAL_FIELDS: dict[str, tuple[str, ...]] = {
    DocumentType.CERTIFICATE_APTITUDE: ("body",),
    DocumentType.CERTIFICATE_SICK_LEAVE: ("body",),
    DocumentType.REFERRAL_LETTER: (),
}


class DocumentIssueSerializer(serializers.Serializer):
    type = serializers.ChoiceField(
        choices=[(t.value, t.label) for t in GENERATED_TYPES],
        help_text="Modèle : certificat d’aptitude, d’arrêt de travail ou lettre d’orientation.",
    )
    purpose = serializers.CharField(
        max_length=150,
        required=False,
        allow_blank=True,
        help_text="Aptitude : activité visée (ex. « la pratique du football »). Obligatoire.",
    )
    recipient = serializers.CharField(
        max_length=150,
        required=False,
        allow_blank=True,
        help_text="Lettre : confrère ou spécialité destinataire. Obligatoire.",
    )
    body = serializers.CharField(
        max_length=2000,
        required=False,
        allow_blank=True,
        help_text="Lettre : motif et résumé clinique (obligatoire). Certificats : remarque.",
    )
    leave_start = serializers.DateField(
        required=False, allow_null=True, help_text="Arrêt de travail : premier jour. Obligatoire."
    )
    leave_days = serializers.IntegerField(
        required=False,
        allow_null=True,
        min_value=1,
        max_value=LEAVE_DAYS_MAX,
        help_text=f"Arrêt de travail : nombre de jours, 1 à {LEAVE_DAYS_MAX}. Obligatoire.",
    )

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        document_type = attrs["type"]
        errors = {
            field: [REQUIRED]
            for field in TYPE_FIELDS[document_type]
            if attrs.get(field) is None or not str(attrs[field]).strip()
        }
        if errors:
            raise serializers.ValidationError(errors)
        kept = TYPE_FIELDS[document_type] + OPTIONAL_FIELDS[document_type]
        return {"type": document_type, **{f: attrs[f] for f in kept if f in attrs}}
