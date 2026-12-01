"""OpenAPI components for the standard error format, reused by every endpoint (ENF-29)."""

from rest_framework import serializers


class ErrorSerializer(serializers.Serializer):
    code = serializers.CharField(help_text="Code d’erreur stable, en snake_case.")
    message = serializers.CharField(help_text="Message en français pour l’utilisateur.")
    # Declared fields are popped by DRF's metaclass, so this does not shadow `.fields`.
    fields = serializers.DictField(  # type: ignore[assignment]
        child=serializers.ListField(child=serializers.CharField()),
        help_text="Erreurs par champ ; vide si l’erreur ne concerne aucun champ.",
    )


class StaleVersionErrorSerializer(ErrorSerializer):
    """HTTP 409 when the client sent an outdated `version` (RG-26, D-23)."""

    modified_by = serializers.CharField()
    modified_at = serializers.DateTimeField()


# Shared by every dependency in the health response (one OpenAPI enum: ServiceStateEnum).
SERVICE_STATES = [("ok", "ok"), ("down", "down")]
# Overall health (OpenAPI enum: StatusEnum, pinned in SPECTACULAR_SETTINGS).
HEALTH_STATES = [("ok", "ok"), ("degraded", "degraded"), ("error", "error")]


class HealthSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=HEALTH_STATES)
    database = serializers.ChoiceField(choices=SERVICE_STATES)
    cache = serializers.ChoiceField(choices=SERVICE_STATES)
