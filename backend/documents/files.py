"""Checking an uploaded attachment (EF-24): PDF, JPG or PNG, 10 Mo at most, real type verified.

The real type comes from the first bytes of the file. The name's extension must agree with it,
and so must the declared type when the client sends one of the accepted types: a renamed
executable, or a PNG called `.pdf`, is refused. The original name is reduced to a safe base
name (no folder, no control character), only ever shown, never used as a path.
"""

import hashlib
import os
from dataclasses import dataclass

from django.core.exceptions import SuspiciousFileOperation
from django.core.files.uploadedfile import UploadedFile
from django.utils.text import get_valid_filename
from rest_framework import serializers

from documents.models import MAX_ATTACHMENT_BYTES, AttachmentMediaType

_SIGNATURES: tuple[tuple[bytes, str], ...] = (
    (b"%PDF-", AttachmentMediaType.PDF),
    (b"\x89PNG\r\n\x1a\n", AttachmentMediaType.PNG),
    (b"\xff\xd8\xff", AttachmentMediaType.JPEG),
)
_EXTENSIONS: dict[str, str] = {
    ".pdf": AttachmentMediaType.PDF,
    ".png": AttachmentMediaType.PNG,
    ".jpg": AttachmentMediaType.JPEG,
    ".jpeg": AttachmentMediaType.JPEG,
}
FILE_NAME_MAX = 150

INVALID_TYPE = "Choisissez un fichier PDF, JPG ou PNG."
TYPE_MISMATCH = (
    "Le contenu du fichier ne correspond pas à son extension : choisissez un vrai PDF, JPG ou PNG."
)
TOO_LARGE = "Le fichier dépasse 10 Mo. Choisissez un fichier plus léger."
EMPTY = "Le fichier est vide."
BAD_NAME = "Le nom du fichier n’est pas valide. Renommez-le puis réessayez."


@dataclass(frozen=True)
class CheckedFile:
    content: bytes
    media_type: str
    file_name: str
    sha256: str

    @property
    def size(self) -> int:
        return len(self.content)


def sniff_media_type(content: bytes) -> str | None:
    for magic, media_type in _SIGNATURES:
        if content.startswith(magic):
            return str(media_type)
    return None


def safe_file_name(name: str) -> str:
    """Base name only, characters limited to letters, digits, `-`, `_` and `.`."""
    base = name.replace("\\", "/").rsplit("/", 1)[-1]
    base = "".join(char for char in base if char.isprintable())
    try:
        cleaned = get_valid_filename(base)
    except SuspiciousFileOperation as exc:
        raise serializers.ValidationError(BAD_NAME, code="invalid_file_name") from exc
    stem, extension = os.path.splitext(cleaned)
    if not stem.strip("._"):
        raise serializers.ValidationError(BAD_NAME, code="invalid_file_name")
    return stem[: FILE_NAME_MAX - len(extension)] + extension


def check_attachment(upload: UploadedFile) -> CheckedFile:
    """The verified file; raises a field ValidationError otherwise (EF-24)."""
    if upload.size is not None and upload.size > MAX_ATTACHMENT_BYTES:
        raise serializers.ValidationError(TOO_LARGE, code="file_too_large")
    content = upload.read(MAX_ATTACHMENT_BYTES + 1)
    if not content:
        raise serializers.ValidationError(EMPTY, code="empty_file")
    if len(content) > MAX_ATTACHMENT_BYTES:
        raise serializers.ValidationError(TOO_LARGE, code="file_too_large")
    file_name = safe_file_name(upload.name or "")
    by_name = _EXTENSIONS.get(os.path.splitext(file_name)[1].lower())
    if by_name is None:
        raise serializers.ValidationError(INVALID_TYPE, code="invalid_file_type")
    real = sniff_media_type(content)
    if real is None or real != by_name:
        raise serializers.ValidationError(TYPE_MISMATCH, code="file_type_mismatch")
    declared = (upload.content_type or "").split(";")[0].strip().lower()
    if declared in AttachmentMediaType.values and declared != real:
        raise serializers.ValidationError(TYPE_MISMATCH, code="file_type_mismatch")
    return CheckedFile(
        content=content,
        media_type=real,
        file_name=file_name,
        sha256=hashlib.sha256(content).hexdigest(),
    )
