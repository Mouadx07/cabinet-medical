"""Prescription business rules (EF-39, EF-40, EF-44, EF-21, RG-17, RG-18, D-52).

- Create: in a consultation, by its doctor only (§3.2 « Auteur », RG-17); optionally from one
  of the doctor's favorite templates (EF-39). The author is the consultation's doctor.
- Draft: the client sends the whole list of lines, `version` required (RG-26); stored lines
  are updated in place by position (stable ids), extra ones removed from the draft.
- Allergy alert (EF-40, RG-18): a line whose medication (DCI, class, or free label) matches a
  non-archived allergy of the patient (substance or « DCI ou classe ») is refused with 409
  `allergy_alert`, unless the line carries `override_justification` (≥ 10 characters after
  trimming). The check blocks every draft save and runs again at validation (an allergy may
  have been added since). An accepted override is audited without its text (D-52).
- Validate (RG-17): at least one line, by the author; numbered `ORD-AAAA-NNNNN` (yearly
  sequence without gaps, Africa/Casablanca year); immutable afterwards. Each line becomes a
  current treatment of the patient (EF-21).
- Cancel (RG-17): draft or validated → cancelled with a reason, kept and shown struck through;
  the current treatments it created are archived. Cancelled is final.
- Renew (EF-44): a validated prescription → a new identical draft, in the given consultation
  (default: the same one) of the same patient, authored by that consultation's doctor.
"""

import re
import unicodedata
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import timedelta
from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from audit.models import AuditAction, AuditResult
from audit.services import log
from common.counters import next_value
from common.errors import BusinessRuleError, ConflictError
from common.locking import StaleVersionError, update_with_version
from common.permissions_matrix import require_author
from consultations.models import Consultation
from documents import pdf
from patients.models import Patient
from patients.services import ensure_editable
from prescriptions.models import (
    LineContent,
    Medication,
    Prescription,
    PrescriptionLine,
    PrescriptionStatus,
    PrescriptionTemplate,
    TemplateLine,
)
from records.models import Allergy, CurrentTreatment

MIN_JUSTIFICATION = 10
LINE_FIELDS = ("medication", "label", "dosage", "form", "posology", "duration_days", "quantity")

ALLERGY_ALERT = (
    "Un médicament correspond à une allergie du patient. Retirez-le ou justifiez la "
    "prescription (au moins 10 caractères)."
)
NOT_DRAFT = "Cette ordonnance n’est plus un brouillon : elle ne peut plus être modifiée."
ALREADY_CANCELLED = "Cette ordonnance est déjà annulée."
EMPTY = "Ajoutez au moins une ligne avant de valider l’ordonnance."
NOT_RENEWABLE = "Seule une ordonnance validée peut être renouvelée."
NOT_PRINTABLE = (
    "Seule une ordonnance validée s’imprime : un brouillon n’a pas encore de numéro et une "
    "ordonnance annulée ne doit plus être remise."
)
OTHER_PATIENT = "Cette consultation concerne un autre patient."
TEMPLATE_UNKNOWN = "Modèle introuvable."
TEMPLATE_NAME_TAKEN = "Vous avez déjà un modèle portant ce nom."
TEMPLATE_ARCHIVED = "Ce modèle est archivé."


# --- Allergy check (EF-40, RG-18) ---------------------------------------------------------


def normalize(text: str) -> str:
    """Accent- and case-insensitive words, each without a plural « s »: « Pénicillines » →
    « penicilline »."""
    plain = unicodedata.normalize("NFKD", text)
    plain = "".join(char for char in plain if not unicodedata.combining(char)).casefold()
    words = re.findall(r"[a-z0-9]+", plain)
    return " ".join(word[:-1] if len(word) > 3 and word.endswith("s") else word for word in words)


def _contains(haystack: str, needle: str) -> bool:
    return bool(needle) and f" {needle} " in f" {haystack} "


@dataclass(frozen=True)
class AllergyAlert:
    line: int  # 0-based index of the line in the prescription
    allergy_id: UUID
    substance: str
    matched_on: str  # "dci" (DCI, name or free label) or "class"


def _line_terms(medication: Medication | None, label: str) -> list[tuple[str, str]]:
    terms = [("dci", normalize(label))]
    if medication is not None:
        terms += [
            ("dci", normalize(medication.dci)),
            ("dci", normalize(medication.brand_name)),
            ("class", normalize(medication.therapeutic_class)),
        ]
    return [(kind, text) for kind, text in terms if text]


def active_allergies(patient: Patient) -> list[Allergy]:
    return list(Allergy.objects.filter(patient=patient, is_archived=False))


def allergy_alerts(
    allergies: Iterable[Allergy], lines: Sequence[tuple[Medication | None, str]]
) -> list[AllergyAlert]:
    """Alerts for `lines` given as (catalog medication, free label), in line order."""
    allergy_terms = [
        (allergy, [normalize(allergy.substance), normalize(allergy.dci_or_class)])
        for allergy in allergies
    ]
    alerts: list[AllergyAlert] = []
    for index, (medication, label) in enumerate(lines):
        terms = _line_terms(medication, label)
        for allergy, needles in allergy_terms:
            matched = next(
                (kind for kind, text in terms for needle in needles if _contains(text, needle)),
                None,
            )
            if matched is not None:
                alerts.append(AllergyAlert(index, allergy.pk, allergy.substance, matched))
    return alerts


def alerts_payload(alerts: Iterable[AllergyAlert]) -> list[dict[str, Any]]:
    return [
        {
            "line": alert.line,
            "allergy": str(alert.allergy_id),
            "substance": alert.substance,
            "matched_on": alert.matched_on,
        }
        for alert in alerts
    ]


def _blocking(alerts: list[AllergyAlert], justifications: Sequence[str]) -> list[AllergyAlert]:
    return [alert for alert in alerts if len(justifications[alert.line]) < MIN_JUSTIFICATION]


def _raise_alerts(alerts: list[AllergyAlert]) -> None:
    if alerts:
        raise ConflictError(
            "allergy_alert", ALLERGY_ALERT, extra={"alerts": alerts_payload(alerts)}
        )


def prescription_alerts(prescription: Prescription) -> list[AllergyAlert]:
    """Current alerts of a stored prescription (uses prefetched allergies when present)."""
    lines = list(prescription.lines.all())
    patient = prescription.consultation.patient
    allergies = [allergy for allergy in patient.allergy_set.all() if not allergy.is_archived]
    return allergy_alerts(allergies, [(line.medication, line.label) for line in lines])


# --- Helpers ------------------------------------------------------------------------------


def _locked(prescription: Prescription) -> Prescription:
    return (
        Prescription.objects.select_for_update(of=("self",))
        .select_related("consultation__patient")
        .get(pk=prescription.pk)
    )


def _ensure_draft(prescription: Prescription) -> None:
    if prescription.status != PrescriptionStatus.DRAFT:
        raise ConflictError("prescription_not_draft", NOT_DRAFT)


def _check_version(prescription: Prescription, version: int) -> None:
    if prescription.version != version:
        raise StaleVersionError(prescription)


def _line_values(line: LineContent | dict[str, Any]) -> dict[str, Any]:
    if isinstance(line, dict):
        return {field: line.get(field) for field in LINE_FIELDS if field in line}
    return {field: getattr(line, field) for field in LINE_FIELDS}


def _create_lines(
    model: type[LineContent], actor: Any, owner: dict[str, Any], lines: Sequence[Any]
) -> None:
    model._default_manager.bulk_create(
        [
            model(
                **owner,
                **_line_values(line),
                **(
                    {"override_justification": line.get("override_justification", "")}
                    if isinstance(line, dict) and model is PrescriptionLine
                    else {}
                ),
                position=index,
                created_by=actor,
                updated_by=actor,
            )
            for index, line in enumerate(lines, start=1)
        ]
    )


def _own_template(actor: Any, template: PrescriptionTemplate) -> PrescriptionTemplate:
    if template.doctor_id != actor.id:
        raise ValidationError({"template": [TEMPLATE_UNKNOWN]})
    if template.is_archived:
        raise ValidationError({"template": [TEMPLATE_ARCHIVED]})
    return template


# --- Create and renew (EF-39, EF-44) --------------------------------------------------------


def create_prescription(
    actor: Any,
    consultation: Consultation,
    *,
    template: PrescriptionTemplate | None = None,
    renewed_from: Prescription | None = None,
) -> Prescription:
    """A new draft in `consultation`, authored by its doctor (RG-17)."""
    require_author(actor, "clinical_drafts.edit", consultation.doctor_id)
    with transaction.atomic():
        patient = (
            Patient.objects.select_for_update(of=("self",))
            .select_related("merged_into")
            .get(pk=consultation.patient_id)
        )
        ensure_editable(patient)
        prescription = Prescription.objects.create(
            consultation=consultation,
            doctor_id=consultation.doctor_id,
            renewed_from=renewed_from,
            created_by=actor,
            updated_by=actor,
        )
        source: Sequence[Any] = ()
        if template is not None:
            source = list(_own_template(actor, template).lines.all())
        elif renewed_from is not None:
            source = list(renewed_from.lines.all())  # without the justifications: re-checked
        _create_lines(PrescriptionLine, actor, {"prescription": prescription}, source)
    return prescription


def renew(
    actor: Any, source: Prescription, consultation: Consultation | None = None
) -> Prescription:
    """EF-44: a new draft identical to a validated prescription."""
    if source.status != PrescriptionStatus.VALIDATED:
        raise ConflictError("prescription_not_renewable", NOT_RENEWABLE)
    target = consultation or source.consultation
    if target.patient_id != source.consultation.patient_id:
        raise ValidationError({"consultation": [OTHER_PATIENT]})
    return create_prescription(actor, target, renewed_from=source)


# --- Draft (EF-39, EF-40) -----------------------------------------------------------------


def update_draft(
    actor: Any, prescription: Prescription, version: int, lines: Sequence[dict[str, Any]]
) -> Prescription:
    """Replace the lines of a draft. Unjustified allergy matches → 409 `allergy_alert`."""
    with transaction.atomic():
        current = _locked(prescription)
        _ensure_draft(current)
        _check_version(current, version)
        justifications = [line.get("override_justification", "") for line in lines]
        alerts = allergy_alerts(
            active_allergies(current.consultation.patient),
            [(line.get("medication"), line.get("label", "")) for line in lines],
        )
        _raise_alerts(_blocking(alerts, justifications))
        alerted = {alert.line for alert in alerts}
        existing = {line.position: line for line in current.lines.all()}
        previous = {
            _override_key(line) for line in existing.values() if line.override_justification
        }
        stored = []
        for index, data in enumerate(lines):
            values = {
                **_full_line_values(data),
                "override_justification": justifications[index] if index in alerted else "",
            }
            stored.append(_save_line(actor, current, existing.pop(index + 1, None), index, values))
        # Lines removed from the draft (RG-17: still a draft, nothing was issued).
        PrescriptionLine.objects.filter(pk__in=[line.pk for line in existing.values()]).delete()
        updated = update_with_version(current, version, actor)
        for alert_line in sorted(alerted):
            line = stored[alert_line]
            if _override_key(line) in previous:
                continue  # the same override, saved again: audited once
            _audit_override(actor, updated, line, [a for a in alerts if a.line == alert_line])
    return updated


LINE_DEFAULTS: dict[str, Any] = {
    "medication": None,
    "label": "",
    "dosage": "",
    "form": "",
    "duration_days": None,
    "quantity": 1,
}


def _full_line_values(data: dict[str, Any]) -> dict[str, Any]:
    return {field: data.get(field, LINE_DEFAULTS.get(field)) for field in LINE_FIELDS}


def _save_line(
    actor: Any,
    prescription: Prescription,
    line: PrescriptionLine | None,
    index: int,
    values: dict[str, Any],
) -> PrescriptionLine:
    """Update a draft line in place (its id stays stable across autosaves), or add it."""
    if line is None:
        return PrescriptionLine.objects.create(
            prescription=prescription,
            position=index + 1,
            created_by=actor,
            updated_by=actor,
            **values,
        )
    if all(getattr(line, field) == value for field, value in values.items()):
        return line
    return update_with_version(line, line.version, actor, **values)


def _override_key(line: PrescriptionLine) -> tuple[Any, ...]:
    return (line.pk, line.medication_id, line.label, line.override_justification)


def _audit_override(
    actor: Any, prescription: Prescription, line: PrescriptionLine, alerts: list[AllergyAlert]
) -> None:
    """D-52: who overrode which allergy on which line — never the justification text."""
    log(
        actor,
        AuditAction.PRESCRIPTION_ALLERGY_OVERRIDE,
        prescription,
        AuditResult.SUCCESS,
        {
            "line_id": str(line.pk),
            "allergy_ids": [str(alert.allergy_id) for alert in alerts],
            "matched_on": sorted({alert.matched_on for alert in alerts}),
            "justification_length": len(line.override_justification),
        },
    )


# --- Validate (RG-17, EF-21) --------------------------------------------------------------


def next_number(year: int) -> str:
    """ORD-AAAA-NNNNN: the yearly sequence locks its counter row until the caller's
    transaction ends, so concurrent validations never share or skip a number."""
    return f"ORD-{year}-{next_value('prescription', year):05d}"


def validate(actor: Any, prescription: Prescription, version: int) -> Prescription:
    with transaction.atomic():
        current = _locked(prescription)
        _ensure_draft(current)
        _check_version(current, version)
        lines = list(current.lines.select_related("medication"))
        if not lines:
            raise BusinessRuleError("prescription_empty", EMPTY)
        patient = (
            Patient.objects.select_for_update(of=("self",))
            .select_related("merged_into")
            .get(pk=current.consultation.patient_id)
        )
        ensure_editable(patient)
        alerts = allergy_alerts(
            active_allergies(patient), [(line.medication, line.label) for line in lines]
        )
        _raise_alerts(_blocking(alerts, [line.override_justification for line in lines]))
        now = timezone.now()
        year = timezone.localtime(now).year
        number = next_number(year)
        validated = update_with_version(
            current,
            version,
            actor,
            status=PrescriptionStatus.VALIDATED,
            number=number,
            validated_at=now,
        )
        start = timezone.localdate(now)
        CurrentTreatment.objects.bulk_create(
            [
                CurrentTreatment(
                    patient=patient,
                    medication=line.display_name[:200],
                    dosage=line.posology[:200],
                    start_date=start,
                    end_date=start + timedelta(days=line.duration_days - 1)
                    if line.duration_days
                    else None,
                    prescription_line=line,
                    created_by=actor,
                    updated_by=actor,
                )
                for line in lines
            ]
        )
        log(
            actor,
            AuditAction.PRESCRIPTION_VALIDATE,
            validated,
            AuditResult.SUCCESS,
            {
                "number": number,
                "line_count": len(lines),
                "allergy_overrides": len({alert.line for alert in alerts}),
            },
        )
    return validated


# --- Cancel (RG-17) -----------------------------------------------------------------------


def cancel(actor: Any, prescription: Prescription, version: int, reason: str) -> Prescription:
    with transaction.atomic():
        current = _locked(prescription)
        if current.status == PrescriptionStatus.CANCELLED:
            raise ConflictError("prescription_cancelled", ALREADY_CANCELLED)
        _check_version(current, version)
        was_validated = current.status == PrescriptionStatus.VALIDATED
        cancelled = update_with_version(
            current,
            version,
            actor,
            status=PrescriptionStatus.CANCELLED,
            cancelled_at=timezone.now(),
            cancel_reason=reason,
        )
        treatments = CurrentTreatment.objects.filter(
            prescription_line__prescription=cancelled, is_archived=False
        )
        archived = 0
        for treatment in treatments:
            update_with_version(treatment, treatment.version, actor, is_archived=True)
            archived += 1
        log(
            actor,
            AuditAction.PRESCRIPTION_CANCEL,
            cancelled,
            AuditResult.SUCCESS,
            {
                "number": cancelled.number or "",
                "was_validated": was_validated,
                "archived_treatments": archived,
            },
        )
    return cancelled


# --- PDF (EF-41, EF-43) ---------------------------------------------------------------------


def print_prescription(actor: Any, prescription: Prescription) -> bytes:
    """The A5 PDF of a validated prescription (EF-41), rendered on demand from its immutable
    content (RG-17). Each print is audited, number only (EF-43, EF-57 « impression »)."""
    if prescription.status != PrescriptionStatus.VALIDATED:
        raise ConflictError("prescription_not_printable", NOT_PRINTABLE)
    content = pdf.prescription_pdf(prescription)
    log(
        actor,
        AuditAction.DOCUMENT_PRINT,
        prescription,
        AuditResult.SUCCESS,
        {"kind": "prescription", "number": prescription.number},
    )
    return content


# --- Favorite templates (EF-39) -----------------------------------------------------------


def _name_taken(actor: Any, name: str, exclude: Any = None) -> bool:
    templates = PrescriptionTemplate.objects.filter(doctor=actor, name=name, is_archived=False)
    return templates.exclude(pk=exclude).exists()


def create_template(actor: Any, name: str, lines: Sequence[dict[str, Any]]) -> PrescriptionTemplate:
    with transaction.atomic():
        if _name_taken(actor, name):
            raise ValidationError({"name": [TEMPLATE_NAME_TAKEN]})
        try:
            with transaction.atomic():
                template = PrescriptionTemplate.objects.create(
                    doctor=actor, name=name, created_by=actor, updated_by=actor
                )
        except IntegrityError:  # a concurrent creation with the same name
            raise ValidationError({"name": [TEMPLATE_NAME_TAKEN]}) from None
        _create_lines(TemplateLine, actor, {"template": template}, lines)
    return template


def update_template(
    actor: Any,
    template: PrescriptionTemplate,
    version: int,
    *,
    name: str | None = None,
    lines: Sequence[dict[str, Any]] | None = None,
) -> PrescriptionTemplate:
    with transaction.atomic():
        current = PrescriptionTemplate.objects.select_for_update().get(pk=template.pk)
        if current.is_archived:
            raise ConflictError("template_archived", TEMPLATE_ARCHIVED)
        if current.version != version:
            raise StaleVersionError(current)
        changes: dict[str, Any] = {}
        if name is not None and name != current.name:
            if _name_taken(actor, name, exclude=current.pk):
                raise ValidationError({"name": [TEMPLATE_NAME_TAKEN]})
            changes["name"] = name
        if lines is not None:
            current.lines.all().delete()  # template lines: a favorite being edited
            _create_lines(TemplateLine, actor, {"template": current}, lines)
        return update_with_version(current, version, actor, **changes)


def archive_template(
    actor: Any, template: PrescriptionTemplate, version: int
) -> PrescriptionTemplate:
    """RG-27: a favorite is archived, never deleted."""
    with transaction.atomic():
        current = PrescriptionTemplate.objects.select_for_update().get(pk=template.pk)
        if current.is_archived:
            raise ConflictError("template_archived", TEMPLATE_ARCHIVED)
        return update_with_version(current, version, actor, is_archived=True)
