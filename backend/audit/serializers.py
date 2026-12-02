"""Read-only representations of the audit log and the chatter (EF-59, D-07, D-12, D-13)."""

from typing import Any

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from audit.chatter import Cursor
from audit.models import AuditAction, AuditEvent, AuditResult


class AuditActorSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    name = serializers.CharField()


class AuditEventSerializer(serializers.ModelSerializer):
    actor = serializers.SerializerMethodField()
    action = serializers.ChoiceField(choices=AuditAction.choices)
    action_label = serializers.CharField(source="get_action_display")
    result = serializers.ChoiceField(choices=AuditResult.choices)
    details = serializers.DictField(help_text="Détails non cliniques de l’événement.")

    class Meta:
        model = AuditEvent
        fields = [
            "id",
            "created_at",
            "actor",
            "actor_role",
            "action",
            "action_label",
            "resource_type",
            "resource_id",
            "ip",
            "request_id",
            "result",
            "details",
        ]
        read_only_fields = fields

    @extend_schema_field(AuditActorSerializer(allow_null=True))
    def get_actor(self, event: AuditEvent) -> dict[str, Any] | None:
        actor = event.actor
        if actor is None:
            return None
        return {"id": actor.pk, "name": actor.get_full_name() or actor.email}


class ChatterChangeSerializer(serializers.Serializer):
    field = serializers.CharField()
    label = serializers.CharField(help_text="Libellé du champ.")  # type: ignore[assignment]
    old = serializers.JSONField(required=False, help_text="Absent pour un champ clinique.")
    new = serializers.JSONField(required=False, help_text="Absent pour un champ clinique.")
    clinical = serializers.BooleanField(required=False)


# Kinds of chatter entry; named `KindEnum` in the OpenAPI schema (ENUM_NAME_OVERRIDES).
CHATTER_KINDS = [("change", "change"), ("note", "note")]


class ChatterEntrySerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=CHATTER_KINDS)
    id = serializers.CharField()
    created_at = serializers.DateTimeField()
    author = AuditActorSerializer(allow_null=True)
    action = serializers.CharField(required=False, help_text="Pour kind = change.")
    changes = ChatterChangeSerializer(many=True, required=False, help_text="Pour kind = change.")
    text = serializers.CharField(required=False, help_text="Pour kind = note.")


class ChatterPageSerializer(serializers.Serializer):
    results = ChatterEntrySerializer(many=True)
    next_cursor = serializers.CharField(
        allow_null=True, help_text="Curseur de la page suivante (paramètre `cursor`)."
    )


class ChatterQuerySerializer(serializers.Serializer):
    cursor = serializers.CharField(
        required=False, max_length=120, help_text="Valeur `next_cursor` de la page précédente."
    )

    def validate_cursor(self, value: str) -> Cursor:
        try:
            return Cursor.decode(value)
        except ValueError:
            raise serializers.ValidationError("Curseur de page invalide.") from None


class InternalNoteCreateSerializer(serializers.Serializer):
    text = serializers.CharField(max_length=2000, trim_whitespace=True)
