"""Optimistic locking (RG-26, D-23): a write based on a stale version is refused, never lost."""

from typing import Any

from django.db import transaction
from rest_framework import serializers

from common.models import BaseModel


class StaleVersionError(Exception):
    """The record changed since the client read it. Rendered as HTTP 409 by common.errors."""

    def __init__(self, current: BaseModel) -> None:
        super().__init__("stale_version")
        self.current = current


def update_with_version[M: BaseModel](
    instance: M,
    expected_version: int,
    actor: Any,
    *,
    audit_action: str | None = None,
    **changes: Any,
) -> M:
    """Apply `changes` only if the stored version is still `expected_version`.

    The row is locked for the duration of the check, so two concurrent writers holding the
    same version cannot both succeed. Returns the fresh, saved instance.

    With `audit_action`, the changed fields are logged as a tracked change (old/new values for
    administrative fields, name only for clinical ones — D-13) in the same transaction: the
    event exists if and only if the update is committed.
    """
    model = type(instance)
    with transaction.atomic():
        current = model._base_manager.select_for_update().get(pk=instance.pk)
        if current.version != expected_version:
            raise StaleVersionError(current)
        before = _snapshot(current, changes) if audit_action else {}
        for field, value in changes.items():
            setattr(current, field, value)
        current.version += 1
        current.updated_by = actor if getattr(actor, "is_authenticated", False) else None
        current.save()
        if audit_action:
            from audit.services import log_change

            log_change(actor, audit_action, current, before, _snapshot(current, changes))
    return current


def _snapshot(instance: BaseModel, fields: Any) -> dict[str, Any]:
    from audit.services import snapshot

    return snapshot(instance, fields)


class VersionedModelSerializer(serializers.ModelSerializer):
    """ModelSerializer for BaseModel subclasses.

    - `version` is returned on read and **required on update** (RG-26).
    - Updates go through `update_with_version`; creates record `created_by`/`updated_by`.
    """

    version = serializers.IntegerField(min_value=1, required=False)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if self.instance is not None and "version" not in attrs:
            raise serializers.ValidationError(
                {"version": [self.fields["version"].error_messages["required"]]}
            )
        return super().validate(attrs)

    def _actor(self) -> Any:
        request = self.context.get("request")
        user = getattr(request, "user", None)
        return user if getattr(user, "is_authenticated", False) else None

    def create(self, validated_data: dict[str, Any]) -> Any:
        validated_data.pop("version", None)
        actor = self._actor()
        validated_data["created_by"] = actor
        validated_data["updated_by"] = actor
        return super().create(validated_data)

    def update(self, instance: Any, validated_data: dict[str, Any]) -> Any:
        expected_version = validated_data.pop("version")
        return update_with_version(instance, expected_version, self._actor(), **validated_data)
