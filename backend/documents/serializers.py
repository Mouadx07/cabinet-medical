"""Attachment API shapes (EF-24). Every descriptive field is clinical (RG-30, D-11)."""

from typing import Any, ClassVar

from django.core.files.uploadedfile import UploadedFile
from rest_framework import serializers

from common.serializers import RoleFilteredFieldsMixin
from documents.files import check_attachment
from documents.models import Document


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
