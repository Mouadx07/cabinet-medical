"""Consultation business rules (EF-33 → EF-37, RG-14 → RG-16, D-47).

- Start (EF-33): from the waiting room — an appointment « En consultation » (EF-31 « Appeler »),
  whose patient it takes — or from the record without an appointment. Any doctor of the clinic
  may open it (shared care, §3.3); the caller becomes its author (`doctor`). One consultation
  per appointment at most (RG-14): a second one → 409 `consultation_exists` with its id.
- Draft (EF-34 → EF-36): autosaved by PATCH with `version` (RG-26), author only (§3.2). RG-15
  ranges and systolic > diastolic are checked on the stored values merged with the patch; BMI
  is recomputed by the server. Autosaves are not audited (EF-57 lists finalisation, avenant).
- Finalize (EF-37): locked and timestamped, audited; the linked appointment goes « En
  consultation → Terminé » in the same transaction (D-47), unless the waiting room already did.
- Finalized → immutable (RG-16): corrections are amendments, appended (audited).
"""

from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from audit.models import AuditAction, AuditResult
from audit.services import log
from common.errors import ConflictError
from common.locking import StaleVersionError, update_with_version
from consultations.models import (
    TEXT_SECTIONS,
    VITAL_RANGES,
    Amendment,
    Consultation,
    ConsultationStatus,
)
from patients.models import Patient
from patients.services import ensure_editable
from scheduling import services as scheduling
from scheduling.models import Appointment, AppointmentStatus

CONSULTATION_EXISTS = "Une consultation existe déjà pour ce rendez-vous."
NOT_IN_CONSULTATION = (
    "Ce rendez-vous n’est pas « En consultation » : appelez d’abord le patient depuis la salle "
    "d’attente."
)
CONSULTATION_FINALIZED = (
    "Cette consultation est finalisée : elle ne peut plus être modifiée. Ajoutez un avenant."
)
ALREADY_FINALIZED = "Cette consultation est déjà finalisée."
NOT_FINALIZED = "Un avenant ne s’ajoute qu’à une consultation finalisée."
PATIENT_MISMATCH = "Ce rendez-vous concerne un autre patient."
PATIENT_REQUIRED = "Choisissez le patient ou le rendez-vous de la consultation."
SYSTOLIC_NOT_ABOVE = "La TA systolique doit être supérieure à la TA diastolique."
UNKNOWN_SECTION = "Section inconnue : {name}."

UNITS = {
    "systolic": "mmHg",
    "diastolic": "mmHg",
    "heart_rate": "bpm",
    "temperature": "°C",
    "weight": "kg",
    "height": "cm",
    "spo2": "%",
    "glycemia": "g/L",
}

# RG-15 highlight: TA ≥ 140/90, température ≥ 38 °C, SpO2 < 94 %.
ABNORMAL_RULES: dict[str, Any] = {
    "systolic": lambda value: value >= 140,
    "diastolic": lambda value: value >= 90,
    "temperature": lambda value: value >= Decimal(38),
    "spo2": lambda value: value < 94,
}


# --- Vitals (EF-34, EF-35, RG-15) ---------------------------------------------------------


def _french(value: Decimal) -> str:
    return f"{value.normalize():f}".replace(".", ",")


def range_message(field: str) -> str:
    low, high = VITAL_RANGES[field]
    return f"Valeur hors plage acceptée : de {_french(low)} à {_french(high)} {UNITS[field]}."


def check_vitals(values: dict[str, Any]) -> None:
    """RG-15 on a full set of vitals (stored values merged with the patch): 400 per field."""
    errors: dict[str, list[str]] = {}
    for field, (low, high) in VITAL_RANGES.items():
        value = values.get(field)
        if value is not None and not low <= Decimal(value) <= high:
            errors[field] = [range_message(field)]
    systolic, diastolic = values.get("systolic"), values.get("diastolic")
    if systolic is not None and diastolic is not None and not errors and systolic <= diastolic:
        errors["systolic"] = [SYSTOLIC_NOT_ABOVE]
    if errors:
        raise ValidationError(errors)


def compute_bmi(weight: Decimal | None, height: Decimal | None) -> Decimal | None:
    """EF-34: weight (kg) / height (m)², 2 decimals; None unless both are measured."""
    if weight is None or height is None:
        return None
    metres = Decimal(height) / 100
    return (Decimal(weight) / (metres * metres)).quantize(Decimal("0.01"), ROUND_HALF_UP)


def abnormal_flags(consultation: Consultation) -> list[str]:
    """Measured vitals to highlight (RG-15), in a stable order."""
    return [
        field
        for field, is_abnormal in ABNORMAL_RULES.items()
        if getattr(consultation, field) is not None and is_abnormal(getattr(consultation, field))
    ]


def check_ai_sections(sections: list[str]) -> list[str]:
    unknown = [name for name in sections if name not in TEXT_SECTIONS]
    if unknown:
        raise ValidationError({"ai_sections": [UNKNOWN_SECTION.format(name=unknown[0])]})
    return list(dict.fromkeys(sections))  # no duplicates, order kept


# --- Start (EF-33, RG-14) -----------------------------------------------------------------


def _exists(consultation_id: Any) -> ConflictError:
    return ConflictError(
        "consultation_exists", CONSULTATION_EXISTS, extra={"consultation_id": str(consultation_id)}
    )


def create_consultation(
    actor: Any, *, patient: Patient | None = None, appointment: Appointment | None = None
) -> Consultation:
    """A new draft, from an appointment « En consultation » or from the record."""
    with transaction.atomic():
        if appointment is not None:
            appointment = Appointment.objects.select_for_update().get(pk=appointment.pk)
            if patient is not None and patient.pk != appointment.patient_id:
                raise ValidationError({"appointment": [PATIENT_MISMATCH]})
            existing = Consultation.objects.filter(appointment=appointment).first()
            if existing is not None:
                raise _exists(existing.pk)
            if appointment.status != AppointmentStatus.IN_CONSULTATION:
                raise ConflictError("appointment_not_in_consultation", NOT_IN_CONSULTATION)
            patient = appointment.patient
        if patient is None:
            raise ValidationError({"patient": [PATIENT_REQUIRED]})
        current = (
            Patient.objects.select_for_update(of=("self",))
            .select_related("merged_into")
            .get(pk=patient.pk)
        )
        ensure_editable(current)
        try:
            with transaction.atomic():
                return Consultation.objects.create(
                    patient=current,
                    doctor=actor,
                    appointment=appointment,
                    created_by=actor,
                    updated_by=actor,
                )
        except IntegrityError:  # RG-14, should the row lock ever be bypassed
            existing = Consultation.objects.filter(appointment=appointment).first()
            if existing is None:
                raise
            raise _exists(existing.pk) from None


# --- Draft (EF-34 → EF-36) ----------------------------------------------------------------


def _locked(consultation: Consultation) -> Consultation:
    return Consultation.objects.select_for_update().get(pk=consultation.pk)


def update_draft(
    actor: Any, consultation: Consultation, version: int, **fields: Any
) -> Consultation:
    """Version-checked autosave of a draft (RG-26). A finalized consultation → 409 (RG-16)."""
    with transaction.atomic():
        current = _locked(consultation)
        if current.is_finalized:
            raise ConflictError("consultation_finalized", CONSULTATION_FINALIZED)
        if current.version != version:
            raise StaleVersionError(current)
        merged = {field: getattr(current, field) for field in VITAL_RANGES}
        merged.update({key: value for key, value in fields.items() if key in VITAL_RANGES})
        check_vitals(merged)
        if "ai_sections" in fields:
            fields["ai_sections"] = check_ai_sections(fields["ai_sections"])
        fields.pop("bmi", None)  # always computed (EF-34)
        fields["bmi"] = compute_bmi(merged["weight"], merged["height"])
        return update_with_version(current, version, actor, **fields)


# --- Finalize (EF-37, D-47) ---------------------------------------------------------------


def finalize(actor: Any, consultation: Consultation, version: int) -> Consultation:
    """Lock and timestamp the consultation; its appointment becomes « Terminé » (D-47)."""
    with transaction.atomic():
        current = _locked(consultation)
        if current.is_finalized:
            raise ConflictError("consultation_already_finalized", ALREADY_FINALIZED)
        if current.version != version:
            raise StaleVersionError(current)
        finalized = update_with_version(
            current,
            version,
            actor,
            status=ConsultationStatus.FINALIZED,
            finalized_at=timezone.now(),
        )
        appointment_completed = False
        if finalized.appointment_id is not None:
            appointment = Appointment.objects.select_for_update().get(pk=finalized.appointment_id)
            # §6.7: « En consultation » can only go to « Terminé »; the waiting room may have
            # done it already (`/complete`), which is left as it is.
            if appointment.status == AppointmentStatus.IN_CONSULTATION:
                scheduling.complete(actor, appointment, appointment.version)
                appointment_completed = True
        log(
            actor,
            AuditAction.CONSULTATION_FINALIZE,
            finalized,
            AuditResult.SUCCESS,
            {"appointment_completed": appointment_completed},
        )
    return finalized


# --- Amendments (RG-16) -------------------------------------------------------------------


def add_amendment(actor: Any, consultation: Consultation, text: str, motive: str) -> Amendment:
    """Append an amendment below a finalized consultation, which stays untouched."""
    with transaction.atomic():
        current = _locked(consultation)
        if not current.is_finalized:
            raise ConflictError("consultation_not_finalized", NOT_FINALIZED)
        amendment = Amendment.objects.create(
            consultation=current,
            text=text,
            motive=motive,
            author=actor,
            created_by=actor,
            updated_by=actor,
        )
        log(
            actor,
            AuditAction.DOCUMENT_AMEND,
            current,
            AuditResult.SUCCESS,
            {"amendment_id": str(amendment.pk)},
        )
    return amendment
