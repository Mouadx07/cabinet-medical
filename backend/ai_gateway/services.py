"""Recording AI calls (IA-07, EF-57 "appel IA"). Metadata only, never clinical content."""

from typing import Any

from django.db import transaction

from ai_gateway.models import AICall, AICallResult
from audit.models import AuditAction, AuditResult
from audit.services import log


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
) -> AICall:
    """Store the trace of one call and the matching audit event (same metadata, atomically)."""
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
        call = AICall.objects.create(user=user, **metadata)
        log(user, AuditAction.AI_CALL, call, outcome, metadata)
    return call
