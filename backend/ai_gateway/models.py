"""Trace of every call to the local AI service (cahier §11 "Appel IA", IA-07).

Metadata only: never the prompt, the notes or the generated text. The link to the
consultation is clinical (D-11): registered in `common.clinical`, never put in audit details.
"""

import uuid
from typing import ClassVar

from django.conf import settings
from django.db import models
from django.utils import timezone


class AICallResult(models.TextChoices):
    SUCCESS = "success", "Succès"
    INVALID_OUTPUT = "invalid_output", "Réponse invalide"
    INVALID_INPUT = "invalid_input", "Entrée refusée"
    UNAVAILABLE = "unavailable", "Service indisponible"
    TIMEOUT = "timeout", "Délai dépassé"
    # D-61: another generation was running on the local model; Ollama was not called.
    BUSY = "busy", "Assistant occupé"
    ERROR = "error", "Erreur"


class AICall(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="+",
        verbose_name="utilisateur",
    )
    consultation = models.ForeignKey(
        "consultations.Consultation",
        verbose_name="consultation",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
    )
    feature = models.CharField("fonction", max_length=32)
    # Blank when the service did not answer (unavailable, timeout): it reports them in `meta`.
    model = models.CharField("modèle", max_length=100, blank=True)
    model_version = models.CharField("version du modèle", max_length=100, blank=True)
    prompt_version = models.CharField("version du prompt", max_length=32, blank=True)
    duration_ms = models.PositiveIntegerField("durée (ms)")
    prompt_tokens = models.PositiveIntegerField("jetons d’entrée", null=True, blank=True)
    completion_tokens = models.PositiveIntegerField("jetons de sortie", null=True, blank=True)
    attempts = models.PositiveSmallIntegerField("tentatives", null=True, blank=True)
    result = models.CharField("résultat", max_length=16, choices=AICallResult.choices)
    created_at = models.DateTimeField("date", default=timezone.now, db_index=True)

    class Meta:
        verbose_name = "appel IA"
        verbose_name_plural = "appels IA"
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.CheckConstraint(
                condition=models.Q(result__in=AICallResult.values), name="ai_call_result_valid"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.feature} {self.model} {self.result}"
