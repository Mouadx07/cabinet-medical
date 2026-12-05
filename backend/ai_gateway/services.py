"""AI gateway (cahier §7.2 steps 2-3, IA-01, IA-05, IA-07, EF-57). Never clinical content.

- `record_ai_call`: the `AICall` row and its audit event "appel IA" (metadata only).
- `generate_soap_draft`: owner check, minimized payload, call to the ai-service, trace.
  Nothing is written to the consultation: the doctor accepts sections later (IA-03, RG-19).
- `transcribe`: dictation (T-51, IA-10). Same owner and draft checks; the audio stays in
  memory and is dropped with the request; only the call's metadata is recorded.
"""

import time
from typing import Any, Final

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from ai_gateway import client
from ai_gateway.errors import MASKED_NOTES_TOO_LONG, PATIENT_SEX_UNSUPPORTED, AIGatewayError
from ai_gateway.masking import mask_patient_identifiers
from ai_gateway.models import AICall, AICallResult
from ai_gateway.serializers import (
    NOTES_MAX_LENGTH,
    AIServiceAnswerSerializer,
    AIServiceTranscriptSerializer,
)
from audit.models import AuditAction, AuditResult
from audit.services import log
from common.errors import ConflictError
from common.permissions_matrix import is_owner
from consultations.models import Consultation
from consultations.services import CONSULTATION_FINALIZED
from patients.models import Sex
from patients.validators import age_on

SOAP_DRAFT: Final = "soap_draft"
TRANSCRIPTION: Final = "transcription"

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
) -> AICall:
    """Store the trace of one call and the matching audit event (same metadata, atomically).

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
    return call


def build_soap_payload(consultation: Consultation, notes: str) -> dict[str, Any]:
    """Exactly what the model needs (IA-05, §7.2 step 3): masked notes, age and sex."""
    patient = consultation.patient
    sex = SEX_TO_AI.get(patient.sex)
    if sex is None:
        raise ConflictError("patient_sex_unsupported", PATIENT_SEX_UNSUPPORTED)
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
        feature=TRANSCRIPTION,
        model=meta["model"],
        prompt_version="",
        duration_ms=meta["duration_ms"],
        result=AICallResult.SUCCESS,
        consultation=consultation,
    )
    return {"text": answer.validated_data["text"], "audio_seconds": meta["audio_seconds"]}
