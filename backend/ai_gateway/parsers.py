"""Raw audio body of a dictation (T-51, IA-10): read into memory, never written to disk.

Not multipart: Django's upload handlers would spool a large file to a temporary file. The
stream is read with a cap, so an oversized body is refused before it is fully read.
"""

from typing import Any, Final

from django.conf import settings
from rest_framework.parsers import BaseParser

from ai_gateway.errors import AIGatewayError

AUDIO_MEDIA_TYPE: Final = "application/octet-stream"


class AudioParser(BaseParser):
    media_type = AUDIO_MEDIA_TYPE

    # DRF stubs type `parse` as returning a mapping; `request.data` is the raw bytes here.
    def parse(  # type: ignore[override]
        self, stream: Any, media_type: str | None = None, parser_context: Any = None
    ) -> bytes:
        limit = int(settings.AI_TRANSCRIBE_MAX_BYTES)
        audio: bytes = stream.read(limit + 1) if stream is not None else b""
        if len(audio) > limit:
            raise AIGatewayError("audio_too_large")
        return audio
