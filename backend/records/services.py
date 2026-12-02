"""Medical record lists (EF-19 → EF-21): add, edit (version-checked), archive; open (EF-57).

Doctor only (§3.2 « Lire le dossier clinique », « Modifier antécédents et allergies »): the
views check the matrix. Changes are audited with field names only, never values (D-13,
the coding conventions §5). A merged or archived patient file is read only (EF-16, EF-17).
"""

from dataclasses import dataclass
from typing import Any

from django.db import transaction
from django.db.models import QuerySet
from rest_framework.exceptions import ValidationError

from audit.models import AuditAction, AuditResult
from audit.services import diff_changes, log, model_label
from common.errors import BusinessRuleError
from common.locking import StaleVersionError, update_with_version
from patients.models import Patient
from patients.services import ensure_editable
from records.models import Allergy, Antecedent, AntecedentType, CurrentTreatment, RecordEntry

ENTRY_ARCHIVED = "Cette ligne est archivée : elle ne peut plus être modifiée."
ALREADY_ARCHIVED = "Cette ligne est déjà archivée."
END_BEFORE_START = "La date de fin doit être postérieure ou égale à la date de début."

RecordModel = type[Antecedent] | type[Allergy] | type[CurrentTreatment]


def _check_dates(model: type[RecordEntry], fields: dict[str, Any]) -> None:
    if model is CurrentTreatment:
        start, end = fields.get("start_date"), fields.get("end_date")
        if start and end and end < start:
            raise ValidationError({"end_date": [END_BEFORE_START]})


def _locked_patient(patient: Patient) -> Patient:
    current = (
        Patient.objects.select_for_update(of=("self",))
        .select_related("merged_into")
        .get(pk=patient.pk)
    )
    ensure_editable(current)
    return current


def add_entry(actor: Any, patient: Patient, model: RecordModel, **fields: Any) -> RecordEntry:
    """A new antecedent, allergy or current treatment on an editable patient file."""
    _check_dates(model, fields)
    with transaction.atomic():
        current = _locked_patient(patient)
        entry = model.objects.create(patient=current, created_by=actor, updated_by=actor, **fields)
        changes = diff_changes(model_label(entry), {}, fields)
        log(actor, AuditAction.RECORD_UPDATE, entry, AuditResult.SUCCESS, {"changes": changes})
    return entry


def update_entry(actor: Any, entry: RecordEntry, version: int, **fields: Any) -> RecordEntry:
    """Version-checked edit (RG-26) of an entry that is not archived."""
    model = type(entry)
    with transaction.atomic():
        current = model._base_manager.select_for_update().get(pk=entry.pk)
        if current.version != version:
            raise StaleVersionError(current)
        if current.is_archived:
            raise BusinessRuleError("entry_archived", ENTRY_ARCHIVED)
        _locked_patient(current.patient)
        merged = {
            name: getattr(current, name)
            for name in ("start_date", "end_date")
            if hasattr(current, name)
        }
        _check_dates(model, {**merged, **fields})
        return update_with_version(
            current, version, actor, audit_action=AuditAction.RECORD_UPDATE, **fields
        )


def archive_entry(actor: Any, entry: RecordEntry, version: int) -> RecordEntry:
    """RG-27: an entry entered by mistake is archived, never deleted."""
    model = type(entry)
    with transaction.atomic():
        current = model._base_manager.select_for_update().get(pk=entry.pk)
        if current.version != version:
            raise StaleVersionError(current)
        if current.is_archived:
            raise BusinessRuleError("already_archived", ALREADY_ARCHIVED)
        _locked_patient(current.patient)
        return update_with_version(
            current, version, actor, audit_action=AuditAction.RECORD_UPDATE, is_archived=True
        )


def entries(
    patient: Patient, model: RecordModel, *, include_archived: bool = False
) -> QuerySet[Any]:
    queryset = model.objects.filter(patient=patient)
    return queryset if include_archived else queryset.filter(is_archived=False)


@dataclass(frozen=True)
class MedicalRecord:
    patient: Patient
    allergies: list[Allergy]
    antecedents: dict[str, list[Antecedent]]
    treatments: list[CurrentTreatment]


def open_record(actor: Any, patient: Patient) -> MedicalRecord:
    """The current record of a patient. Opening it is audited (EF-57), without content."""
    antecedents: dict[str, list[Antecedent]] = {value: [] for value in AntecedentType.values}
    for antecedent in entries(patient, Antecedent):
        antecedents[antecedent.type].append(antecedent)
    record = MedicalRecord(
        patient=patient,
        allergies=list(entries(patient, Allergy)),
        antecedents=antecedents,
        treatments=list(entries(patient, CurrentTreatment)),
    )
    log(actor, AuditAction.RECORD_OPEN, patient, AuditResult.SUCCESS)
    return record
