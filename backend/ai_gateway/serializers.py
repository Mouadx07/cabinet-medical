"""SOAP draft (cahier §7.3, T-34) and dictation (T-51) requests and responses.

The ai-service validates its output strictly (IA-02); Django checks it again against the
same shape before showing it (defence in depth). Unknown keys are dropped.
"""

from typing import Any

from rest_framework import serializers

NOTES_MAX_LENGTH = 10_000  # same limit as the ai-service (T-33)
TEXT_MAX_LENGTH = 4_000
ITEM_MAX_LENGTH = 300
ITEMS_MAX = 20

NOTES_BLANK = "Saisissez vos notes avant de générer le brouillon."


class SoapDraftNotesSerializer(serializers.Serializer[Any]):
    notes = serializers.CharField(
        max_length=NOTES_MAX_LENGTH,
        trim_whitespace=False,
        help_text="Notes du médecin, telles qu’affichées (rien n’est enregistré).",
    )

    def validate_notes(self, value: str) -> str:
        if not value.strip():
            raise serializers.ValidationError(NOTES_BLANK)
        return value


def _text() -> serializers.CharField:
    return serializers.CharField(max_length=TEXT_MAX_LENGTH, allow_null=True, allow_blank=False)


class SoapConstantesSerializer(serializers.Serializer[Any]):
    ta_systolique = serializers.IntegerField(allow_null=True)
    ta_diastolique = serializers.IntegerField(allow_null=True)
    temperature = serializers.FloatField(allow_null=True)
    fc = serializers.IntegerField(allow_null=True)
    poids = serializers.FloatField(allow_null=True)
    spo2 = serializers.IntegerField(allow_null=True)


class SoapObjectifSerializer(serializers.Serializer[Any]):
    constantes = SoapConstantesSerializer()
    examen = _text()


class SoapDraftSerializer(serializers.Serializer[Any]):
    """IA-F1 output (§7.3). A section absent from the notes is null."""

    subjectif = _text()
    objectif = SoapObjectifSerializer()
    analyse = _text()
    plan = _text()
    informations_manquantes = serializers.ListField(
        child=serializers.CharField(max_length=ITEM_MAX_LENGTH), max_length=ITEMS_MAX
    )
    avertissements = serializers.ListField(
        child=serializers.CharField(max_length=ITEM_MAX_LENGTH), max_length=ITEMS_MAX
    )


class DraftMetaSerializer(serializers.Serializer[Any]):
    """What the ai-service reports about the call (IA-07). Never shown with content."""

    model = serializers.CharField(max_length=100)
    model_version = serializers.CharField(max_length=100, allow_null=True, allow_blank=True)
    prompt_version = serializers.CharField(max_length=32)
    duration_ms = serializers.IntegerField(min_value=0)
    prompt_tokens = serializers.IntegerField(min_value=0, allow_null=True)
    completion_tokens = serializers.IntegerField(min_value=0, allow_null=True)
    attempts = serializers.IntegerField(min_value=1, max_value=32767)


class AIServiceAnswerSerializer(serializers.Serializer[Any]):
    """Body of a 200 from the ai-service `POST /v1/soap-draft`."""

    draft = SoapDraftSerializer()
    meta = DraftMetaSerializer()


class SoapDraftResponseSerializer(serializers.Serializer[Any]):
    draft = SoapDraftSerializer()
    model = serializers.CharField(help_text="Modèle local qui a rédigé le brouillon.")
    prompt_version = serializers.CharField()


# --- Dictation (T-51, IA-F2, IA-10) ----------------------------------------------------------


class TranscriptMetaSerializer(serializers.Serializer[Any]):
    """What the ai-service reports about a transcription (IA-07). Never the text."""

    model = serializers.CharField(max_length=100)
    device = serializers.ChoiceField(choices=["cpu", "cuda"])
    compute_type = serializers.CharField(max_length=20)
    audio_seconds = serializers.FloatField(min_value=0)
    duration_ms = serializers.IntegerField(min_value=0)


class AIServiceTranscriptSerializer(serializers.Serializer[Any]):
    """Body of a 200 from the ai-service `POST /v1/transcribe`."""

    text = serializers.CharField(
        max_length=NOTES_MAX_LENGTH, allow_blank=True, trim_whitespace=False
    )
    meta = TranscriptMetaSerializer()


class TranscriptionResponseSerializer(serializers.Serializer[Any]):
    text = serializers.CharField(
        allow_blank=True,
        help_text="Texte dicté, en français, à insérer par le médecin (rien n’est enregistré).",
    )
    audio_seconds = serializers.FloatField(help_text="Durée de l’enregistrement, en secondes.")
