"""T-11: AI call trace — metadata only, audited (IA-07, EF-57)."""

import pytest

from accounts.tests.factories import UserFactory
from ai_gateway.models import AICall, AICallResult
from ai_gateway.services import record_ai_call
from audit.models import AuditAction, AuditEvent, AuditResult

pytestmark = pytest.mark.django_db

CONTENT_FIELDS = {"prompt", "notes", "response", "output", "content", "text", "draft", "input"}


def _record(result=AICallResult.SUCCESS):
    return record_ai_call(
        UserFactory.create(),
        feature="soap_draft",
        model="qwen2.5:7b",
        model_version="sha256:abc",
        prompt_version="soap_v1",
        duration_ms=1840,
        prompt_tokens=412,
        completion_tokens=230,
        result=result,
    )


def test_ia07_ai_call_record_stores_metadata_only_and_audits():
    call = _record()

    call.refresh_from_db()
    assert (call.model, call.prompt_version, call.duration_ms) == ("qwen2.5:7b", "soap_v1", 1840)
    assert (call.prompt_tokens, call.completion_tokens) == (412, 230)
    assert not {field.name for field in AICall._meta.get_fields()} & CONTENT_FIELDS
    event = AuditEvent.objects.get(action=AuditAction.AI_CALL)
    assert event.actor == call.user
    assert event.resource_type == "ai_gateway.aicall"
    assert event.resource_id == str(call.pk)
    assert event.result == AuditResult.SUCCESS
    assert set(event.details) == {
        "feature",
        "model",
        "model_version",
        "prompt_version",
        "duration_ms",
        "prompt_tokens",
        "completion_tokens",
        "result",
    }


@pytest.mark.parametrize(
    "result", [AICallResult.UNAVAILABLE, AICallResult.TIMEOUT, AICallResult.INVALID_OUTPUT]
)
def test_ia07_failed_ai_call_is_audited_as_failure(result):
    call = _record(result)

    event = AuditEvent.objects.get(action=AuditAction.AI_CALL)
    assert call.result == result
    assert event.result == AuditResult.FAILURE
    assert event.details["result"] == result
