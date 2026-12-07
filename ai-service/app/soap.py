"""SOAP draft from the doctor's notes (cahier §7.2 step 4-5, §7.3, IA-02, IA-04, IA-06, IA-09).

- Input: notes, age and sex only; any other field is refused (IA-05, defence in depth).
- The versioned prompt is the system message; the notes go in the user message between
  `<notes>` delimiters, as data (IA-09). Delimiters typed inside the notes are neutralised.
- Ollama is asked for JSON constrained by the `SoapDraft` schema, temperature 0.
- The answer is validated with Pydantic. Invalid → exactly one more attempt → controlled
  error `ai_invalid_output` (IA-02). Transport failures are not retried, so "Ollama down" is
  known in under 3 s (IA-04). The whole draft runs under one deadline (IA-06).
- Vitals then go through the grounding and RG-15 checks of `app.vitals`; notes that speak to
  the assistant get the IA-09 warning of `app.guard`.
- One log event per draft with metadata only, never the notes or the draft (IA-07).
"""

import asyncio
import logging
import re
import time
from dataclasses import dataclass
from typing import Annotated, Any, Final, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    field_validator,
)

from app.errors import ServiceError
from app.guard import instruction_warnings
from app.ollama import ChatResult, OllamaClient, OllamaError, OllamaTimeout, OllamaUnavailable
from app.prompts import SOAP_PROMPT_VERSION
from app.vitals import check_vitals

logger = logging.getLogger("medicab_ai.soap")

NOTES_MAX_LENGTH: Final = 10_000
AGE_MAX: Final = 130
TEXT_MAX_LENGTH: Final = 4_000
ITEM_MAX_LENGTH: Final = 300
ITEMS_MAX: Final = 20
MAX_ATTEMPTS: Final = 2  # the first call and exactly one retry (§7.2 step 5)
OLLAMA_OPTIONS: Final = {"temperature": 0}

SEX_LABELS: Final = {"M": "homme", "F": "femme"}
_DELIMITER_RE = re.compile(r"<\s*/?\s*notes\s*>", re.IGNORECASE)
NEUTRALISED_DELIMITER: Final = "[balise retirée]"

Text = Annotated[str, StringConstraints(max_length=TEXT_MAX_LENGTH)] | None
Item = Annotated[str, StringConstraints(max_length=ITEM_MAX_LENGTH)]  # blank ones dropped
Items = Annotated[list[Item], Field(max_length=ITEMS_MAX)]

# Strict: a bool, a numeric string or 92.0 for an integer is an error, not a conversion (IA-02).
_STRICT = ConfigDict(extra="forbid", allow_inf_nan=False, strict=True)


def _blank_to_none(value: str | None) -> str | None:
    """A blank section is an absent one (§7.3: absent → null)."""
    return value if value is None or value.strip() else None


def _drop_blank_items(items: list[str]) -> list[str]:
    return [item for item in items if item.strip()]


class SoapRequest(BaseModel):
    """What Django sends: nothing that identifies the patient (IA-05)."""

    model_config = ConfigDict(extra="forbid")

    notes: Annotated[str, StringConstraints(min_length=1, max_length=NOTES_MAX_LENGTH)]
    age: Annotated[int, Field(ge=0, le=AGE_MAX)]
    sex: Literal["M", "F"]

    @field_validator("notes")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("notes vides")
        return value


class Constantes(BaseModel):
    """Exactly the §7.3 keys. A value absent from the notes is null."""

    model_config = _STRICT

    ta_systolique: int | None
    ta_diastolique: int | None
    temperature: float | None
    fc: int | None
    poids: float | None
    spo2: int | None


class Objectif(BaseModel):
    model_config = _STRICT

    constantes: Constantes
    examen: Text

    _examen = field_validator("examen")(_blank_to_none)


class SoapDraft(BaseModel):
    """Output format of IA-F1 (cahier §7.3). Absent sections are null."""

    model_config = _STRICT

    subjectif: Text
    objectif: Objectif
    analyse: Text
    plan: Text
    informations_manquantes: Items
    avertissements: Items

    _texts = field_validator("subjectif", "analyse", "plan")(_blank_to_none)
    _items = field_validator("informations_manquantes", "avertissements")(_drop_blank_items)


class DraftMeta(BaseModel):
    """Call metadata for Django's AICall row (IA-07). No content."""

    model: str
    model_version: str | None
    prompt_version: str
    duration_ms: int
    prompt_tokens: int | None
    completion_tokens: int | None
    attempts: int


class SoapDraftResponse(BaseModel):
    draft: SoapDraft
    meta: DraftMeta


SOAP_SCHEMA: Final[dict[str, Any]] = SoapDraft.model_json_schema()


class _InvalidOutput(Exception):
    """The model answered twice outside the schema."""


@dataclass
class CallUsage:
    attempts: int = 0
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    last: ChatResult | None = None

    def add(self, chat: ChatResult) -> None:
        self.last = chat
        self.prompt_tokens = _sum(self.prompt_tokens, chat.prompt_tokens)
        self.completion_tokens = _sum(self.completion_tokens, chat.completion_tokens)


def _sum(total: int | None, value: int | None) -> int | None:
    if value is None:
        return total
    return (total or 0) + value


def neutralise_delimiters(notes: str) -> str:
    return _DELIMITER_RE.sub(NEUTRALISED_DELIMITER, notes)


def build_messages(request: SoapRequest, system_prompt: str) -> list[dict[str, str]]:
    patient = f"Patient : {SEX_LABELS[request.sex]}, {request.age} ans."
    notes = neutralise_delimiters(request.notes)
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": f"{patient}\n<notes>\n{notes}\n</notes>"},
    ]


def apply_vitals_checks(draft: SoapDraft, notes: str) -> SoapDraft:
    vitals, warnings = check_vitals(draft.objectif.constantes.model_dump(), notes)
    if not warnings:
        return draft
    constantes = Constantes.model_validate(vitals)
    objectif = draft.objectif.model_copy(update={"constantes": constantes})
    return draft.model_copy(
        update={"objectif": objectif, "avertissements": [*draft.avertissements, *warnings]}
    )


def apply_instruction_guard(draft: SoapDraft, notes: str) -> SoapDraft:
    """Add the IA-09 warning when the notes speak to the assistant (`app.guard`)."""
    warnings = instruction_warnings(notes)
    if not warnings:
        return draft
    return draft.model_copy(update={"avertissements": [*draft.avertissements, *warnings]})


async def _draft(
    ollama: OllamaClient, messages: list[dict[str, str]], usage: CallUsage
) -> SoapDraft:
    for attempt in range(1, MAX_ATTEMPTS + 1):
        usage.attempts = attempt
        chat = await ollama.chat(
            messages,
            format=SOAP_SCHEMA,
            options=OLLAMA_OPTIONS,
            prompt_version=SOAP_PROMPT_VERSION,
        )
        usage.add(chat)
        try:
            return SoapDraft.model_validate_json(chat.content)
        except ValidationError:
            # Never log the error: it quotes the model's output.
            continue
    raise _InvalidOutput


async def generate_soap_draft(
    ollama: OllamaClient, request: SoapRequest, system_prompt: str, deadline: float
) -> SoapDraftResponse:
    usage = CallUsage()
    started = time.perf_counter()
    result = "error"
    try:
        async with asyncio.timeout(deadline):
            draft = await _draft(ollama, build_messages(request, system_prompt), usage)
        result = "ok"
    except (TimeoutError, OllamaTimeout):
        result = "timeout"
        raise ServiceError(504, "ai_timeout") from None
    except (OllamaUnavailable, OllamaError):
        result = "unavailable"
        raise ServiceError(503, "ai_unavailable") from None
    except _InvalidOutput:
        result = "invalid_output"
        raise ServiceError(502, "ai_invalid_output") from None
    finally:
        duration_ms = round((time.perf_counter() - started) * 1000)
        logger.info(
            "soap_draft",
            extra={
                "result": result,
                "attempts": usage.attempts,
                "model": ollama.model,
                "model_version": usage.last.model_version if usage.last else None,
                "prompt_version": SOAP_PROMPT_VERSION,
                "duration_ms": duration_ms,
                "prompt_tokens": usage.prompt_tokens,
                "completion_tokens": usage.completion_tokens,
            },
        )
    return SoapDraftResponse(
        draft=apply_instruction_guard(apply_vitals_checks(draft, request.notes), request.notes),
        meta=DraftMeta(
            model=usage.last.model if usage.last else ollama.model,
            model_version=usage.last.model_version if usage.last else None,
            prompt_version=SOAP_PROMPT_VERSION,
            duration_ms=duration_ms,
            prompt_tokens=usage.prompt_tokens,
            completion_tokens=usage.completion_tokens,
            attempts=usage.attempts,
        ),
    )
