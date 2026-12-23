"""Audit log and internal notes (EF-57 to EF-59, RG-28, D-12, D-13, D-21, D-33).

Both tables are append-only: a row-level PostgreSQL trigger (migration 0002) refuses every
UPDATE and DELETE. TRUNCATE is not blocked (test cleanup, D-33). Neither model inherits
`BaseModel`: they are never edited, so they carry no optimistic-locking version.
"""

import uuid
from typing import Any, ClassVar

from django.conf import settings
from django.db import models
from django.utils import timezone


class AuditAction(models.TextChoices):
    """Every event of EF-57. Later tasks emit the ones that belong to them."""

    LOGIN_SUCCESS = "login.success", "Connexion réussie"
    LOGIN_FAILURE = "login.failure", "Connexion échouée"
    ACCOUNT_LOCKED = "account.locked", "Verrouillage du compte"
    PATIENT_CREATE = "patient.create", "Création de patient"
    PATIENT_UPDATE = "patient.update", "Modification de patient"
    PATIENT_MERGE = "patient.merge", "Fusion de patients"
    PATIENT_ARCHIVE = "patient.archive", "Archivage de patient"
    PATIENT_RESTORE = "patient.restore", "Restauration de patient"
    RECORD_OPEN = "record.open", "Ouverture d’un dossier clinique"
    CONSULTATION_FINALIZE = "consultation.finalize", "Finalisation"
    DOCUMENT_AMEND = "document.amend", "Avenant"
    DOCUMENT_PRINT = "document.print", "Impression"
    DATA_EXPORT = "data.export", "Export"
    INVOICE_ISSUE = "invoice.issue", "Facture émise"
    CREDIT_NOTE_ISSUE = "credit_note.issue", "Avoir"
    PAYMENT_RECORD = "payment.record", "Paiement"
    USER_ROLE_CHANGE = "user.role_change", "Changement de rôle"
    # Account administration (T-08, D-40): beyond EF-57, kept for accountability.
    USER_CREATE = "user.create", "Création de compte"
    USER_UPDATE = "user.update", "Modification de compte"
    USER_DEACTIVATE = "user.deactivate", "Désactivation de compte"
    USER_REACTIVATE = "user.reactivate", "Réactivation de compte"
    USER_UNLOCK = "user.unlock", "Déverrouillage de compte"
    AI_CALL = "ai.call", "Appel IA"
    RECORD_UPDATE = "record.update", "Modification d’un enregistrement"
    # Prescriptions (T-37): validation is a finalisation (EF-57), the override is RG-18 (D-52).
    PRESCRIPTION_VALIDATE = "prescription.validate", "Validation d’ordonnance"
    PRESCRIPTION_CANCEL = "prescription.cancel", "Annulation d’ordonnance"
    PRESCRIPTION_ALLERGY_OVERRIDE = "prescription.allergy_override", "Alerte allergie outrepassée"
    # Documents (T-38): issuing a certificate or a letter is a finalisation (EF-57).
    DOCUMENT_ISSUE = "document.issue", "Émission de document"
    # Reminders (T-56, EF-66): one event per e-mail, by the system (no actor).
    REMINDER_SEND = "reminder.send", "Rappel de rendez-vous envoyé"
    # No-show forecast (T-62, EF-74, D-65): one event per training run, by the system.
    PREDICTION_MODEL_TRAINED = "prediction.model_trained", "Modèle de prévision entraîné"


class AuditResult(models.TextChoices):
    SUCCESS = "success", "Succès"
    FAILURE = "failure", "Échec"
    DENIED = "denied", "Refusé"
    # A trained model that does not beat the baseline is not published (EF-74, D-65).
    REJECTED = "rejected", "Rejeté"


class AuditEvent(models.Model):
    """One line of the audit log (cahier §11 "Événement d’audit"). Append-only (RG-28)."""

    id = models.BigAutoField(primary_key=True)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
        verbose_name="acteur",
    )
    # Every role the actor held, joined with « + » (D-69): « MEDECIN+RESPONSABLE ».
    actor_role = models.CharField("rôle", max_length=64, blank=True)
    action = models.CharField("action", max_length=32, choices=AuditAction.choices)
    resource_type = models.CharField("type de ressource", max_length=64, blank=True)
    resource_id = models.CharField("identifiant de ressource", max_length=64, blank=True)
    created_at = models.DateTimeField("horodatage", default=timezone.now, db_index=True)
    ip = models.GenericIPAddressField("adresse IP", null=True, blank=True)
    request_id = models.CharField("identifiant de requête", max_length=64, blank=True)
    result = models.CharField("résultat", max_length=8, choices=AuditResult.choices)
    details = models.JSONField("détails", default=dict, blank=True)

    class Meta:
        verbose_name = "événement d’audit"
        verbose_name_plural = "événements d’audit"
        ordering: ClassVar[list[str]] = ["-created_at", "-id"]
        indexes: ClassVar[list[models.Index]] = [
            models.Index(fields=["resource_type", "resource_id", "-created_at"], name="audit_res"),
            models.Index(fields=["actor", "-created_at"], name="audit_actor"),
            models.Index(fields=["action", "-created_at"], name="audit_action"),
        ]
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.CheckConstraint(
                condition=models.Q(result__in=AuditResult.values), name="audit_event_result_valid"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.created_at:%Y-%m-%d %H:%M:%S} {self.action} {self.result}"

    def save(self, *args: Any, **kwargs: Any) -> None:
        if not self._state.adding:
            raise ValueError("Le journal d’audit est en ajout seul (RG-28).")
        super().save(*args, **kwargs)


class InternalNote(models.Model):
    """Administrative note in a record's chatter (D-12). Append-only, never clinical."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+", verbose_name="auteur"
    )
    resource_type = models.CharField("type de ressource", max_length=64)
    resource_id = models.CharField("identifiant de ressource", max_length=64)
    text = models.TextField("texte", max_length=2000)
    created_at = models.DateTimeField("date", default=timezone.now)

    class Meta:
        verbose_name = "note interne"
        verbose_name_plural = "notes internes"
        indexes: ClassVar[list[models.Index]] = [
            models.Index(fields=["resource_type", "resource_id", "-created_at"], name="note_res"),
        ]
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.CheckConstraint(
                condition=~models.Q(text=""), name="audit_internalnote_text_not_empty"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.resource_type}/{self.resource_id} @ {self.created_at:%Y-%m-%d %H:%M}"

    def save(self, *args: Any, **kwargs: Any) -> None:
        if not self._state.adding:
            raise ValueError("Les notes internes sont en ajout seul (D-12).")
        super().save(*args, **kwargs)
