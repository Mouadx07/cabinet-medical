"""Patient summary before a consultation (cahier §7.1 IA-F3, M-16, T-52).

Same guardrails as the SOAP draft (`app.soap`):

- Input: age, sex and the patient's past finalized consultations, each under an opaque
  reference (« C1 », « C2 »…), never a name, CIN, phone, e-mail or database id (IA-05). Any
  other field is refused. Django masks the texts and picks the consultations (at most 10).
- The versioned prompt is the system message; the record goes in the user message between
  `<dossier>` delimiters, as data (IA-09). Delimiters and reference tags typed inside the
  texts are neutralised, so a text cannot pretend to be another consultation.
- Ollama is asked for JSON constrained by the `PatientSummary` schema, where each source
  must be one of the references sent (enum), temperature 0.
- The answer is validated with Pydantic, then every source is checked against the references
  sent: a sentence without a source or with an unknown one is an invalid answer (IA-F3).
  Invalid → exactly one more attempt → controlled error `ai_invalid_output` (IA-02).
- « 5 lignes maximum » (IA-F3) is read as at most 5 sentences of at most 300 characters.
- One log event per summary with metadata only, never the record or the summary (IA-07).
"""

import asyncio
import copy
import datetime
import logging
import re
import time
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
from app.ollama import OllamaClient, OllamaError, OllamaTimeout, OllamaUnavailable
from app.prompts import SUMMARY_PROMPT_VERSION
from app.soap import (
    AGE_MAX,
    MAX_ATTEMPTS,
    OLLAMA_OPTIONS,
    SEX_LABELS,
    CallUsage,
    DraftMeta,
)

logger = logging.getLogger("medicab_ai.summary")

CONSULTATIONS_MAX: Final = 10
FIELD_MAX_LENGTH: Final = 1_000  # Django cuts each text to this length
AMENDMENTS_MAX: Final = 10
SENTENCES_MAX: Final = 5
SENTENCE_MAX_LENGTH: Final = 300
REF_PATTERN: Final = r"^C\d{1,2}$"

_DELIMITER_RE = re.compile(r"<\s*/?\s*dossier\s*>", re.IGNORECASE)
_REF_TAG_RE = re.compile(r"\[\s*C\s*\d+\s*\]", re.IGNORECASE)
NEUTRALISED_DELIMITER: Final = "[balise retirée]"
NEUTRALISED_REF: Final = "[référence retirée]"

Ref = Annotated[str, StringConstraints(pattern=REF_PATTERN)]
FieldText = Annotated[str, StringConstraints(max_length=FIELD_MAX_LENGTH)]

_STRICT = ConfigDict(extra="forbid", strict=True)


class DossierConsultation(BaseModel):
    """One past finalized consultation, as Django sends it (IA-05: no identifier)."""

    model_config = ConfigDict(extra="forbid")

    ref: Ref
    date: datetime.date
    motif: FieldText = ""
    diagnostic: FieldText = ""
    conduite: FieldText = ""
    avenants: Annotated[list[FieldText], Field(max_length=AMENDMENTS_MAX)] = []


class SummaryRequest(BaseModel):
    """What Django sends: nothing that identifies the patient (IA-05)."""

    model_config = ConfigDict(extra="forbid")

    age: Annotated[int, Field(ge=0, le=AGE_MAX)]
    sex: Literal["M", "F"]
    consultations: Annotated[
        list[DossierConsultation], Field(min_length=1, max_length=CONSULTATIONS_MAX)
    ]

    @field_validator("consultations")
    @classmethod
    def _unique_refs(cls, value: list[DossierConsultation]) -> list[DossierConsultation]:
        refs = [consultation.ref for consultation in value]
        if len(set(refs)) != len(refs):
            raise ValueError("références en double")
        return value

    @property
    def refs(self) -> list[str]:
        return [consultation.ref for consultation in self.consultations]


class SummarySentence(BaseModel):
    model_config = _STRICT

    texte: Annotated[str, StringConstraints(min_length=1, max_length=SENTENCE_MAX_LENGTH)]
    sources: Annotated[list[str], Field(min_length=1, max_length=CONSULTATIONS_MAX)]

    @field_validator("texte")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("phrase vide")
        return value.strip()


class PatientSummary(BaseModel):
    """Output format of IA-F3: 1 to 5 sentences, each with its source consultations."""

    model_config = _STRICT

    phrases: Annotated[list[SummarySentence], Field(min_length=1, max_length=SENTENCES_MAX)]


class SummaryResponse(BaseModel):
    summary: PatientSummary
    meta: DraftMeta


SUMMARY_SCHEMA: Final[dict[str, Any]] = PatientSummary.model_json_schema()


def summary_schema(refs: list[str]) -> dict[str, Any]:
    """The schema sent to Ollama: each source must be one of the references sent."""
    schema = copy.deepcopy(SUMMARY_SCHEMA)
    schema["$defs"]["SummarySentence"]["properties"]["sources"]["items"]["enum"] = list(refs)
    return schema


class _InvalidOutput(Exception):
    """The model answered twice outside the schema or with an unknown source."""


def neutralise(text: str) -> str:
    text = _DELIMITER_RE.sub(NEUTRALISED_DELIMITER, text)
    return _REF_TAG_RE.sub(NEUTRALISED_REF, text)


def _consultation_block(consultation: DossierConsultation) -> str:
    lines = [f"[{consultation.ref}] Consultation du {consultation.date.strftime('%d/%m/%Y')}"]
    labelled = (
        ("Motif", consultation.motif),
        ("Diagnostic", consultation.diagnostic),
        ("Conduite à tenir", consultation.conduite),
    )
    lines += [f"{label} : {neutralise(text)}" for label, text in labelled if text.strip()]
    lines += [f"Avenant : {neutralise(text)}" for text in consultation.avenants if text.strip()]
    return "\n".join(lines)


def build_messages(request: SummaryRequest, system_prompt: str) -> list[dict[str, str]]:
    patient = f"Patient : {SEX_LABELS[request.sex]}, {request.age} ans."
    dossier = "\n\n".join(_consultation_block(c) for c in request.consultations)
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": f"{patient}\n<dossier>\n{dossier}\n</dossier>"},
    ]


def _grounded(summary: PatientSummary, refs: list[str]) -> PatientSummary | None:
    """Every sentence cites at least one reference sent; duplicates are dropped (IA-F3)."""
    known = set(refs)
    sentences = []
    for sentence in summary.phrases:
        if any(source not in known for source in sentence.sources):
            return None
        sources = list(dict.fromkeys(sentence.sources))
        sentences.append(sentence.model_copy(update={"sources": sources}))
    return summary.model_copy(update={"phrases": sentences})


async def _summarise(
    ollama: OllamaClient, request: SummaryRequest, system_prompt: str, usage: CallUsage
) -> PatientSummary:
    messages = build_messages(request, system_prompt)
    schema = summary_schema(request.refs)
    for attempt in range(1, MAX_ATTEMPTS + 1):
        usage.attempts = attempt
        chat = await ollama.chat(
            messages,
            format=schema,
            options=OLLAMA_OPTIONS,
            prompt_version=SUMMARY_PROMPT_VERSION,
        )
        usage.add(chat)
        try:
            summary = PatientSummary.model_validate_json(chat.content)
        except ValidationError:
            # Never log the error: it quotes the model's output.
            continue
        grounded = _grounded(summary, request.refs)
        if grounded is not None:
            return grounded
    raise _InvalidOutput


async def generate_patient_summary(
    ollama: OllamaClient, request: SummaryRequest, system_prompt: str, deadline: float
) -> SummaryResponse:
    usage = CallUsage()
    started = time.perf_counter()
    result = "error"
    try:
        async with asyncio.timeout(deadline):
            summary = await _summarise(ollama, request, system_prompt, usage)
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
            "patient_summary",
            extra={
                "result": result,
                "attempts": usage.attempts,
                "model": ollama.model,
                "model_version": usage.last.model_version if usage.last else None,
                "prompt_version": SUMMARY_PROMPT_VERSION,
                "duration_ms": duration_ms,
                "prompt_tokens": usage.prompt_tokens,
                "completion_tokens": usage.completion_tokens,
            },
        )
    return SummaryResponse(
        summary=summary,
        meta=DraftMeta(
            model=usage.last.model if usage.last else ollama.model,
            model_version=usage.last.model_version if usage.last else None,
            prompt_version=SUMMARY_PROMPT_VERSION,
            duration_ms=duration_ms,
            prompt_tokens=usage.prompt_tokens,
            completion_tokens=usage.completion_tokens,
            attempts=usage.attempts,
        ),
    )
