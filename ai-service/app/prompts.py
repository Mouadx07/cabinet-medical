"""Versioned prompts (the coding conventions §7, IA-07): one file per version in `ai-service/prompts/`.

A prompt is loaded once at startup. LLM prompts are Markdown (`.md`); the dictation prompt
is plain text (`.txt`, Whisper's `initial_prompt`). A missing or empty file stops the service
from starting rather than letting it answer with an unknown prompt.
"""

import re
from pathlib import Path

PROMPTS_DIR = Path(__file__).resolve().parent.parent / "prompts"
SOAP_PROMPT_VERSION = "soap_v2"
SUMMARY_PROMPT_VERSION = "summary_v1"
DICTATION_PROMPT_VERSION = "dictation_v1"

_VERSION_RE = re.compile(r"^[a-z0-9_]{1,40}$")


class PromptNotFound(RuntimeError):
    """The requested prompt version has no file, or the file is empty."""


def load_prompt(version: str, directory: Path = PROMPTS_DIR, *, extension: str = "md") -> str:
    if not _VERSION_RE.fullmatch(version) or extension not in {"md", "txt"}:
        raise PromptNotFound(version)
    path = directory / f"{version}.{extension}"
    try:
        text = path.read_text(encoding="utf-8").strip()
    except OSError as exc:
        raise PromptNotFound(version) from exc
    if not text:
        raise PromptNotFound(version)
    return text
