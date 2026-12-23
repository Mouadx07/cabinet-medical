"""Writing the audit log (EF-57, RG-28, D-13, D-21) — the only way services record events.

    audit.log(actor, AuditAction.PATIENT_ARCHIVE, patient, AuditResult.SUCCESS, {"reason": …})

Rules:
- Never clinical content in `details` (the coding conventions §5): a top-level key named like a registered
  clinical field is refused, and field changes keep only the name of clinical fields (D-13).
- IP and request id come from the current request (`common.request_context`).
"""

import hashlib
from collections.abc import Iterable, Mapping
from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from django.db.models import Model

from accounts.models import User, normalize_email_address
from audit.models import AuditAction, AuditEvent, AuditResult
from common.clinical import CLINICAL_FIELDS, clinical_fields_for
from common.request_context import current_client_ip, current_request_id

ROLE_SEPARATOR = "+"  # `actor_role` of an account with several roles (D-69)


class ClinicalContentError(ValueError):
    """Raised when a caller tries to put clinical content in an audit event."""


def model_label(obj_or_model: Any) -> str:
    return str(obj_or_model._meta.label_lower)


def _clinical_names() -> set[str]:
    return {name for fields in CLINICAL_FIELDS.values() for name in fields}


def _check_details(details: Mapping[str, Any]) -> None:
    forbidden = set(details) & _clinical_names()
    if forbidden:
        raise ClinicalContentError(
            f"Clinical content is not allowed in audit details: {sorted(forbidden)}"
        )


def _actor_or_none(actor: Any) -> User | None:
    return actor if isinstance(actor, User) and actor.pk is not None else None


def log(
    actor: Any,
    action: AuditAction | str,
    resource: Model | None = None,
    result: AuditResult | str = AuditResult.SUCCESS,
    details: Mapping[str, Any] | None = None,
    *,
    resource_type: str = "",
    resource_id: Any = "",
) -> AuditEvent:
    """Append one event. `resource` (a model instance) sets type and id; or pass them."""
    details = dict(details or {})
    _check_details(details)
    user = _actor_or_none(actor)
    if resource is not None:
        resource_type = resource_type or model_label(resource)
        resource_id = resource_id or resource.pk
    return AuditEvent.objects.create(
        actor=user,
        actor_role=ROLE_SEPARATOR.join(user.roles) if user else "",
        action=str(action),
        resource_type=resource_type,
        resource_id="" if resource_id in (None, "") else str(resource_id),
        ip=current_client_ip(),
        request_id=current_request_id(),
        result=str(result),
        details=details,
    )


# --- Field changes (D-13) -------------------------------------------------------------------


def _json_value(value: Any) -> Any:
    if value is None or isinstance(value, bool | int | float | str):
        return value
    if isinstance(value, Model):
        return str(value.pk)
    if isinstance(value, UUID | Decimal):
        return str(value)
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, list | tuple):
        return [_json_value(item) for item in value]
    if isinstance(value, dict):
        return {str(key): _json_value(item) for key, item in value.items()}
    return str(value)


def diff_changes(
    label: str, before: Mapping[str, Any], after: Mapping[str, Any]
) -> list[dict[str, Any]]:
    """Changed fields between two snapshots, sorted by name.

    Administrative fields keep `old` and `new`; clinical fields (common.clinical) keep only
    the field name and `clinical: true` (D-13).
    """
    clinical = set(clinical_fields_for(label))
    changes: list[dict[str, Any]] = []
    for field in sorted(after):
        old, new = before.get(field), after[field]
        if _json_value(old) == _json_value(new):
            continue
        if field in clinical:
            changes.append({"field": field, "clinical": True})
        else:
            changes.append({"field": field, "old": _json_value(old), "new": _json_value(new)})
    return changes


def snapshot(instance: Model, fields: Iterable[str]) -> dict[str, Any]:
    """Current values of `fields` (foreign keys as ids)."""
    values: dict[str, Any] = {}
    for name in fields:
        field = instance._meta.get_field(name)
        attname = getattr(field, "attname", name)
        values[name] = getattr(instance, attname)
    return values


def log_change(
    actor: Any,
    action: AuditAction | str,
    instance: Model,
    before: Mapping[str, Any],
    after: Mapping[str, Any],
) -> AuditEvent | None:
    """Tracked change of a record (chatter + audit). Nothing is logged when nothing changed."""
    changes = diff_changes(model_label(instance), before, after)
    if not changes:
        return None
    return log(actor, action, instance, AuditResult.SUCCESS, {"changes": changes})


# --- Logins (EF-57, D-21) -------------------------------------------------------------------


def email_sha256(email: str) -> str:
    return hashlib.sha256(normalize_email_address(email).encode("utf-8")).hexdigest()


def log_login_success(user: User) -> AuditEvent:
    return log(user, AuditAction.LOGIN_SUCCESS, user, AuditResult.SUCCESS)


def log_login_failure(email: str, *, reason: str = "invalid_credentials") -> AuditEvent:
    """Failed login. Known account → actor set; unknown e-mail → actor null + hash (D-21)."""
    user = User.objects.filter(email=normalize_email_address(email)).first()
    if user is None:
        return log(
            None,
            AuditAction.LOGIN_FAILURE,
            None,
            AuditResult.FAILURE,
            {"reason": "unknown_email", "email_sha256": email_sha256(email)},
            resource_type=model_label(User),
        )
    return log(user, AuditAction.LOGIN_FAILURE, user, AuditResult.FAILURE, {"reason": reason})
