"""Uploaded images of the document header (EF-62): clinic logo, doctor signature and stamp.

PNG or JPEG only, recognised by their first bytes (the file name and the declared type are
not trusted), at most 1 MB. SVG is refused: it can carry scripts.
"""

import base64
from typing import Any

from django.core.files.uploadedfile import UploadedFile
from rest_framework import serializers

MAX_IMAGE_BYTES = 1024 * 1024

_SIGNATURES = (
    (b"\x89PNG\r\n\x1a\n", "image/png"),
    (b"\xff\xd8\xff", "image/jpeg"),
)

INVALID_TYPE = "Choisissez une image PNG ou JPEG."
TOO_LARGE = "L’image dépasse 1 Mo. Choisissez une image plus légère."
EMPTY = "Le fichier est vide."


def sniff_image_type(content: bytes) -> str | None:
    for magic, media_type in _SIGNATURES:
        if content.startswith(magic):
            return media_type
    return None


def read_image(upload: UploadedFile) -> tuple[bytes, str]:
    """Bytes and media type of a valid upload; raises a field ValidationError otherwise."""
    if upload.size is not None and upload.size > MAX_IMAGE_BYTES:
        raise serializers.ValidationError(TOO_LARGE, code="image_too_large")
    content = upload.read(MAX_IMAGE_BYTES + 1)
    if not content:
        raise serializers.ValidationError(EMPTY, code="empty_file")
    if len(content) > MAX_IMAGE_BYTES:
        raise serializers.ValidationError(TOO_LARGE, code="image_too_large")
    media_type = sniff_image_type(content)
    if media_type is None:
        raise serializers.ValidationError(INVALID_TYPE, code="invalid_image")
    return content, media_type


def data_url(content: Any, media_type: str) -> str | None:
    """`data:` URL shown by the settings screens; None when there is no image."""
    if not content or not media_type:
        return None
    return f"data:{media_type};base64,{base64.b64encode(bytes(content)).decode('ascii')}"


class ImageField(serializers.FileField):
    """Multipart image validated by `read_image`; its value is `(bytes, media_type)`."""

    def to_internal_value(self, data: Any) -> Any:
        upload: UploadedFile = super().to_internal_value(data)  # type: ignore[assignment]
        return read_image(upload)
