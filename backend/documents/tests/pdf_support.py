"""Helpers of the PDF tests (T-38): text extraction with pypdf, and tiny real PNG images for the
logo, the signature and the stamp."""

import io
import re
import struct
import zlib

from pypdf import PdfReader


def pdf_reader(content: bytes) -> PdfReader:
    assert content.startswith(b"%PDF-")
    return PdfReader(io.BytesIO(content))


def pdf_text(content: bytes) -> str:
    """The text of every page, whitespace (incl. non-breaking spaces) folded to one space."""
    text = " ".join(page.extract_text() or "" for page in pdf_reader(content).pages)
    return re.sub(r"\s+", " ", text.replace(chr(0x00A0), " ").replace(chr(0x202F), " "))


def png(width: int = 4, height: int = 4, rgb: tuple[int, int, int] = (20, 60, 120)) -> bytes:
    """A valid PNG of one colour (no image library needed)."""

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    row = b"\x00" + bytes(rgb) * width
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(row * height))
        + chunk(b"IEND", b"")
    )
