"""AI gateway (cahier §7.2 steps 2-3, IA-01, IA-05, IA-07, EF-57). Never clinical content.

- `record_ai_call`: the `AICall` row and its audit event "appel IA" (metadata only).
- `generate_soap_draft`: owner check, minimized payload, call to the ai-service, trace.
  Nothing is written to the consultation: the doctor accepts sections later (IA-03, RG-19).
- `generate_patient_summary`: ≤ 5-sentence summary of the patient's past finalized
  consultations, each sentence linked to its sources (T-52, IA-F3). Read only.
- `transcribe`: dictation (T-51, IA-10). Same owner and draft checks; the audio stays in
  memory and is dropped with the request; only the call's metadata is recorded.
"""

import time
from typing import Any, Final

from django.db import transaction
from django.db.models import Prefetch
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from ai_gateway import client
from ai_gateway.errors import MASKED_NOTES_TOO_LONG, PATIENT_SEX_UNSUPPORTED, AIGatewayError
from ai_gateway.masking import mask_patient_identifiers
from ai_gateway.models import AICall, AICallResult
from ai_gateway.serializers import (
    NOTES_MAX_LENGTH,
    AIServiceAnswerSerializer,
    AIServiceSummaryAnswerSerializer,
    AIServiceTranscriptSerializer,
)
from audit.models import AuditAction, AuditResult
from audit.services import log
from common import metrics
from common.errors import ConflictError
from common.permissions_matrix import is_owner
from consultations.models import Amendment, Consultation, ConsultationStatus
from consultations.services import CONSULTATION_FINALIZED
from patients.models import Sex
from patients.validators import age_on

SOAP_DRAFT: Final = "soap_draft"
TRANSCRIPTION: Final = "transcription"
PATIENT_SUMMARY: Final = "patient_summary"

# IA-F3 summary input (T-52, project owner's choice of 5 Dec 2026): the patient's finalized
# consultations only, since every sentence must point to its source consultation; the 10
# most recent; per consultation its date, reason, diagnosis (+ ICD-10), plan and amendments,
# each text masked then cut to 1,000 characters (keeps the prompt within IA-06 on CPU).
SUMMARY_CONSULTATIONS_MAX: Final = 10
SUMMARY_TEXT_MAX_LENGTH: Final = 1_000
SUMMARY_AMENDMENTS_MAX: Final = 10

# The ai-service accepts only "M" | "F" (T-33). Every patient value is mapped explicitly;
# anything else never reaches the service.
SEX_TO_AI: Final[dict[str, str]] = {Sex.MALE: "M", Sex.FEMALE: "F"}


def record_ai_call(
    user: Any,
    *,
    feature: str,
    model: str,
    model_version: str = "",
    prompt_version: str,
    duration_ms: int,
    prompt_tokens: int | None = None,
    completion_tokens: int | None = None,
    result: AICallResult | str,
    consultation: Consultation | None = None,
    attempts: int | None = None,
    started: float | None = None,
) -> AICall:
    """Store the trace of one call and the matching audit event (same metadata, atomically).

    `started` (`time.monotonic()` before the call to the ai-service) also records the call in
    the Prometheus metrics (ENF-26): end-to-end duration, function and outcome only.

    The consultation link and the attempts stay on the row only: the link is clinical (D-11)
    and never goes into the audit details.
    """
    metadata: dict[str, Any] = {
        "feature": feature,
        "model": model,
        "model_version": model_version,
        "prompt_version": prompt_version,
        "duration_ms": duration_ms,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "result": str(result),
    }
    outcome = AuditResult.SUCCESS if str(result) == AICallResult.SUCCESS else AuditResult.FAILURE
    with transaction.atomic():
        call = AICall.objects.create(
            user=user, consultation=consultation, attempts=attempts, **metadata
        )
        log(user, AuditAction.AI_CALL, call, outcome, metadata)
    if started is not None:
        metrics.observe_ai_call(feature, str(result), time.monotonic() - started)
    return call


def _ai_sex(patient: Any) -> str:
    sex = SEX_TO_AI.get(patient.sex)
    if sex is None:
        raise ConflictError("patient_sex_unsupported", PATIENT_SEX_UNSUPPORTED)
    return sex


def build_soap_payload(consultation: Consultation, notes: str) -> dict[str, Any]:
    """Exactly what the model needs (IA-05, §7.2 step 3): masked notes, age and sex."""
    patient = consultation.patient
    sex = _ai_sex(patient)
    masked = mask_patient_identifiers(notes, patient)
    # Placeholders can be longer than what they replace; the ai-service refuses longer notes.
    if len(masked) > NOTES_MAX_LENGTH:
        raise ValidationError({"notes": [MASKED_NOTES_TOO_LONG]})
    return {
        "notes": masked,
        "age": age_on(patient.birth_date, timezone.localdate(consultation.date)),
        "sex": sex,
    }


def _elapsed_ms(started: float) -> int:
    return round((time.monotonic() - started) * 1000)


def ensure_author_draft(user: Any, consultation: Consultation) -> None:
    """The AI works only on the caller's own draft (§3.2 « Auteur », RG-16)."""
    if not is_owner(user, consultation):
        raise PermissionDenied()
    if consultation.is_finalized:
        raise ConflictError("consultation_finalized", CONSULTATION_FINALIZED)


def generate_soap_draft(user: Any, consultation: Consultation, notes: str) -> dict[str, Any]:
    """SOAP draft for the author of a draft consultation (§7.2 steps 2-3).

    The view has already checked the role (`ai.use`); this checks the ownership.
    """
    ensure_author_draft(user, consultation)
    payload = build_soap_payload(consultation, notes)

    started = time.monotonic()
    try:
        body = client.post_soap_draft(payload)
        answer = AIServiceAnswerSerializer(data=body)
        if not answer.is_valid():
            raise client.AIServiceFailure(client.INVALID_OUTPUT, AICallResult.INVALID_OUTPUT)
    except client.AIServiceFailure as failure:
        # The service reported no metadata: model and prompt version stay blank.
        record_ai_call(
            user,
            started=started,
            feature=SOAP_DRAFT,
            model="",
            prompt_version="",
            duration_ms=_elapsed_ms(started),
            result=failure.result,
            consultation=consultation,
        )
        raise AIGatewayError(failure.code) from None

    meta = answer.validated_data["meta"]
    record_ai_call(
        user,
        started=started,
        feature=SOAP_DRAFT,
        model=meta["model"],
        model_version=meta["model_version"] or "",
        prompt_version=meta["prompt_version"],
        duration_ms=meta["duration_ms"],
        prompt_tokens=meta["prompt_tokens"],
        completion_tokens=meta["completion_tokens"],
        result=AICallResult.SUCCESS,
        consultation=consultation,
        attempts=meta["attempts"],
    )
    return {
        "draft": answer.validated_data["draft"],
        "model": meta["model"],
        "prompt_version": meta["prompt_version"],
    }


def transcribe(user: Any, consultation: Consultation, audio: bytes) -> dict[str, Any]:
    """French text of a dictation for the author of a draft (T-51, IA-F2, IA-10).

    The text is only returned: the doctor inserts it in a field and saves the draft as usual
    (RG-19). Nothing about the audio or the text is stored, the trace holds metadata only.
    """
    ensure_author_draft(user, consultation)
    if not audio:
        raise AIGatewayError("audio_empty")
    started = time.monotonic()
    try:
        body = client.post_transcription(audio)
        answer = AIServiceTranscriptSerializer(data=body)
        if not answer.is_valid():
            raise client.AIServiceFailure(client.INVALID_OUTPUT, AICallResult.INVALID_OUTPUT)
    except client.AIServiceFailure as failure:
        record_ai_call(
            user,
            started=started,
            feature=TRANSCRIPTION,
            model="",
            prompt_version="",
            duration_ms=_elapsed_ms(started),
            result=failure.result,
            consultation=consultation,
        )
        raise AIGatewayError(failure.code) from None

    meta = answer.validated_data["meta"]
    record_ai_call(
        user,
        started=started,
        feature=TRANSCRIPTION,
        model=meta["model"],
        prompt_version="",
        duration_ms=meta["duration_ms"],
        result=AICallResult.SUCCESS,
        consultation=consultation,
    )
    return {"text": answer.validated_data["text"], "audio_seconds": meta["audio_seconds"]}


# --- Patient summary (T-52, IA-F3, M-16) -----------------------------------------------------


def summary_history(consultation: Consultation) -> list[Consultation]:
    """The patient's finalized consultations other than this one, most recent first."""
    amendments = Amendment.objects.order_by("created_at")
    return list(
        Consultation.objects.filter(
            patient_id=consultation.patient_id, status=ConsultationStatus.FINALIZED
        )
        .exclude(pk=consultation.pk)
        .prefetch_related(Prefetch("amendments", queryset=amendments))
        .order_by("-date", "-created_at")[:SUMMARY_CONSULTATIONS_MAX]
    )


def _summary_text(text: str, patient: Any) -> str:
    """Masked first, then cut: a cut never leaves half an identifier unmasked (IA-05)."""
    return mask_patient_identifiers(text, patient)[:SUMMARY_TEXT_MAX_LENGTH]


def build_summary_payload(
    consultation: Consultation, history: list[Consultation]
) -> tuple[dict[str, Any], dict[str, Consultation]]:
    """Exactly what the model needs (IA-05): age, sex and the masked history under opaque
    references « C1 »… (never a database id). Returns the payload and the reference map."""
    patient = consultation.patient
    sex = _ai_sex(patient)
    sources: dict[str, Consultation] = {}
    items = []
    for index, past in enumerate(history, start=1):
        ref = f"C{index}"
        sources[ref] = past
        diagnosis = past.diagnosis
        if past.icd10_code:
            diagnosis = f"{diagnosis} (CIM-10 {past.icd10_code})".strip()
        amendments = list(past.amendments.all())[-SUMMARY_AMENDMENTS_MAX:]
        items.append(
            {
                "ref": ref,
                "date": timezone.localdate(past.date).isoformat(),
                "motif": _summary_text(past.visit_reason, patient),
                "diagnostic": _summary_text(diagnosis, patient),
                "conduite": _summary_text(past.plan, patient),
                "avenants": [_summary_text(a.text, patient) for a in amendments],
            }
        )
    payload = {
        "age": age_on(patient.birth_date, timezone.localdate(consultation.date)),
        "sex": sex,
        "consultations": items,
    }
    return payload, sources


def generate_patient_summary(user: Any, consultation: Consultation) -> dict[str, Any]:
    """Summary of the record for the author of a draft consultation (IA-F3).

    Read only: the summary is returned, never saved (RG-19). With no finalized consultation
    to summarise the model is not called and the summary is empty.
    """
    ensure_author_draft(user, consultation)
    history = summary_history(consultation)
    if not history:
        return {"sentences": [], "consultations_count": 0, "model": None, "prompt_version": None}
    payload, sources = build_summary_payload(consultation, history)

    started = time.monotonic()
    try:
        body = client.post_patient_summary(payload)
        answer = AIServiceSummaryAnswerSerializer(data=body, context={"refs": list(sources)})
        if not answer.is_valid():
            raise client.AIServiceFailure(client.INVALID_OUTPUT, AICallResult.INVALID_OUTPUT)
    except client.AIServiceFailure as failure:
        record_ai_call(
            user,
            started=started,
            feature=PATIENT_SUMMARY,
            model="",
            prompt_version="",
            duration_ms=_elapsed_ms(started),
            result=failure.result,
            consultation=consultation,
        )
        raise AIGatewayError(failure.code) from None

    meta = answer.validated_data["meta"]
    record_ai_call(
        user,
        started=started,
        feature=PATIENT_SUMMARY,
        model=meta["model"],
        model_version=meta["model_version"] or "",
        prompt_version=meta["prompt_version"],
        duration_ms=meta["duration_ms"],
        prompt_tokens=meta["prompt_tokens"],
        completion_tokens=meta["completion_tokens"],
        result=AICallResult.SUCCESS,
        consultation=consultation,
        attempts=meta["attempts"],
    )
    sentences = [
        {
            "text": sentence["texte"],
            "sources": [
                {"id": sources[ref].pk, "date": timezone.localdate(sources[ref].date)}
                for ref in dict.fromkeys(sentence["sources"])
            ],
        }
        for sentence in answer.validated_data["summary"]["phrases"]
    ]
    return {
        "sentences": sentences,
        "consultations_count": len(history),
        "model": meta["model"],
        "prompt_version": meta["prompt_version"],
    }
