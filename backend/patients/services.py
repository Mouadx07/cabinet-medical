"""Patient files (EF-12 → EF-18, RG-05 → RG-07, RG-26, RG-27, EF-57).

Views stay thin and call these functions; access is declared by the views with the matrix
actions `patients.view`, `patients.manage` and `patients.merge` (§3.2).
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date
from typing import Any

from django.db import IntegrityError, transaction
from django.db.models import F, Func, Q, QuerySet, Value
from django.db.models.functions import Lower
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from audit.models import AuditAction, AuditResult
from audit.services import diff_changes, log, model_label
from common.counters import next_value
from common.errors import BusinessRuleError
from common.locking import StaleVersionError, update_with_version
from common.validators import normalize_phone
from patients.models import Patient, PatientStatus
from patients.relations import patient_relations

COUNTER_KEY = "patient"

CIN_TAKEN = "Une fiche existe déjà avec cette CIN ({file_number})."
CIN_TAKEN_NOW = "Une fiche vient d’être enregistrée avec cette CIN."
DUPLICATE_SUSPECTED = (
    "Une ou plusieurs fiches portent déjà ce nom, ce prénom et cette date de naissance. "
    "Ouvrez la fiche existante ou justifiez la création."
)
JUSTIFICATION_REQUIRED = "Indiquez pourquoi il ne s’agit pas de la même personne."
PATIENT_ARCHIVED = "Cette fiche est archivée : restaurez-la avant de la modifier."
PATIENT_MERGED = "Cette fiche a été fusionnée dans {file_number} : elle ne peut plus être modifiée."
ALREADY_ARCHIVED = "Cette fiche est déjà archivée."
NOT_ARCHIVED = "Seule une fiche archivée peut être restaurée."
MERGE_SAME = "Choisissez deux fiches différentes à fusionner."
MERGE_TARGET_NOT_ACTIVE = "La fiche conservée doit être active."
MERGE_SOURCE_MERGED = "Cette fiche a déjà été fusionnée."
MERGE_NOT_CONFIRMED = "Confirmez explicitement la fusion des deux fiches."
MERGE_CIN_CONFLICT = (
    "Les deux fiches portent des CIN différentes : corrigez la CIN erronée avant de les fusionner."
)
MERGE_CONFLICT = (
    "La fusion est impossible : certains éléments des deux fiches entrent en conflit "
    "(par exemple deux rendez-vous au même moment)."
)

# Administrative fields a user may write (file number, status and merge link never: RG-07).
EDITABLE_FIELDS = (
    "last_name",
    "first_name",
    "sex",
    "birth_date",
    "cin",
    "phone",
    "email",
    "address",
    "city",
    "emergency_contact_name",
    "emergency_contact_phone",
    "coverage_organism",
    "registration_number",
    "is_ald",
    "reminder_consent",
)


# --- Duplicates (EF-13, RG-05) --------------------------------------------------------------


class Match:
    CIN = "cin"
    IDENTITY = "identity"
    CHOICES = ((CIN, "Même CIN"), (IDENTITY, "Même nom, prénom et date de naissance"))


@dataclass(frozen=True)
class Candidate:
    patient: Patient
    match: str


def _clean(value: str | None) -> str:
    return (value or "").strip()


def find_duplicates(
    *,
    last_name: str = "",
    first_name: str = "",
    birth_date: date | None = None,
    cin: str | None = None,
    exclude: Patient | None = None,
) -> list[Candidate]:
    """Files close to the given identity: same CIN, or same last name + first name + birth
    date compared without accents nor case (RG-05). Merged files are left out (their target
    is the file to open); archived ones are kept so they can be restored instead."""
    queryset: QuerySet[Patient] = Patient.objects.exclude(status=PatientStatus.MERGED)
    if exclude is not None:
        queryset = queryset.exclude(pk=exclude.pk)
    candidates: dict[Any, Candidate] = {}
    if cin:
        for patient in queryset.filter(cin=cin):
            candidates[patient.pk] = Candidate(patient, Match.CIN)
    last, first = _clean(last_name), _clean(first_name)
    if last and first and birth_date is not None:
        same_identity = queryset.filter(
            birth_date=birth_date,
            last_name__unaccent__iexact=last,
            first_name__unaccent__iexact=first,
        )
        for patient in same_identity:
            candidates.setdefault(patient.pk, Candidate(patient, Match.IDENTITY))
    return sorted(candidates.values(), key=lambda c: (c.match != Match.CIN, c.patient.file_number))


def _ensure_cin_free(cin: str | None, *, exclude: Patient | None = None) -> None:
    """RG-05: a CIN already registered blocks the creation (or the change)."""
    if not cin:
        return
    taken = Patient.objects.filter(cin=cin)
    if exclude is not None:
        taken = taken.exclude(pk=exclude.pk)
    existing = taken.first()
    if existing is not None:
        raise ValidationError({"cin": [CIN_TAKEN.format(file_number=existing.file_number)]})


def candidate_payload(candidate: Candidate) -> dict[str, Any]:
    from patients.serializers import DuplicateCandidateSerializer

    return dict(DuplicateCandidateSerializer(candidate).data)


# --- Creation (EF-12, RG-05, RG-07) ---------------------------------------------------------


def _new_file_number() -> str:
    """RG-07: P-AAAA-NNNNN, numbered per year (clinic time zone), never reused."""
    year = timezone.localdate().year
    return f"P-{year}-{next_value(COUNTER_KEY, year):05d}"


def create_patient(actor: Any, *, duplicate_justification: str = "", **fields: Any) -> Patient:
    """EF-12. A known CIN refuses the creation; the same identity needs a justification,
    which is audited (RG-05). The file number is given here and never changes (RG-07)."""
    data = {name: value for name, value in fields.items() if name in EDITABLE_FIELDS}
    data["cin"] = data.get("cin") or None
    justification = _clean(duplicate_justification)
    with transaction.atomic():
        _ensure_cin_free(data["cin"])
        candidates = find_duplicates(
            last_name=data["last_name"],
            first_name=data["first_name"],
            birth_date=data["birth_date"],
        )
        if candidates and not justification:
            raise BusinessRuleError(
                "duplicate_suspected",
                DUPLICATE_SUSPECTED,
                fields={"duplicate_justification": [JUSTIFICATION_REQUIRED]},
                extra={"candidates": [candidate_payload(c) for c in candidates]},
            )
        patient = Patient(**data, created_by=actor, updated_by=actor)
        patient.file_number = _new_file_number()
        try:
            with transaction.atomic():
                patient.save()
        except IntegrityError as exc:  # same CIN saved concurrently
            raise ValidationError({"cin": [CIN_TAKEN_NOW]}) from exc
        details: dict[str, Any] = {"file_number": patient.file_number}
        if candidates:
            details["duplicate_candidates"] = [str(c.patient.pk) for c in candidates]
            details["duplicate_justification"] = justification
        log(actor, AuditAction.PATIENT_CREATE, patient, AuditResult.SUCCESS, details)
    return patient


# --- Update, archive, restore (EF-17, RG-26, RG-27) -----------------------------------------


def ensure_editable(patient: Patient) -> None:
    if patient.status == PatientStatus.ARCHIVED:
        raise BusinessRuleError("patient_archived", PATIENT_ARCHIVED)
    if patient.status == PatientStatus.MERGED:
        target = patient.merged_into
        raise BusinessRuleError(
            "patient_merged",
            PATIENT_MERGED.format(file_number=target.file_number if target else ""),
        )


def _locked(patient: Patient) -> Patient:
    return Patient.objects.select_for_update().get(pk=patient.pk)


def update_patient(actor: Any, patient: Patient, version: int, **fields: Any) -> Patient:
    """Administrative fields only, version-checked (RG-26), old/new values audited (D-13)."""
    changes = {name: value for name, value in fields.items() if name in EDITABLE_FIELDS}
    if "cin" in changes:
        changes["cin"] = changes["cin"] or None
    with transaction.atomic():
        current = _locked(patient)
        if current.version != version:
            raise StaleVersionError(current)
        ensure_editable(current)
        _ensure_cin_free(changes.get("cin"), exclude=current)
        try:
            with transaction.atomic():
                return update_with_version(
                    current, version, actor, audit_action=AuditAction.PATIENT_UPDATE, **changes
                )
        except IntegrityError as exc:  # same CIN saved concurrently
            raise ValidationError({"cin": [CIN_TAKEN_NOW]}) from exc


def archive_patient(actor: Any, patient: Patient, version: int) -> Patient:
    """EF-17 / RG-27: never deleted; hidden from the default search; restorable."""
    with transaction.atomic():
        current = _locked(patient)
        if current.version != version:
            raise StaleVersionError(current)
        if current.status == PatientStatus.ARCHIVED:
            raise BusinessRuleError("already_archived", ALREADY_ARCHIVED)
        ensure_editable(current)
        return update_with_version(
            current,
            version,
            actor,
            audit_action=AuditAction.PATIENT_ARCHIVE,
            status=PatientStatus.ARCHIVED,
        )


def restore_patient(actor: Any, patient: Patient, version: int) -> Patient:
    """EF-17: an archived file becomes active again."""
    with transaction.atomic():
        current = _locked(patient)
        if current.version != version:
            raise StaleVersionError(current)
        if current.status != PatientStatus.ARCHIVED:
            raise BusinessRuleError("not_archived", NOT_ARCHIVED)
        return update_with_version(
            current,
            version,
            actor,
            audit_action=AuditAction.PATIENT_RESTORE,
            status=PatientStatus.ACTIVE,
        )


# --- Merge (EF-16) --------------------------------------------------------------------------


def _move_relations(actor: Any, source: Patient, target: Patient) -> dict[str, int]:
    """Point every record of `source` to `target`. Versioned records get a new version so a
    form opened before the merge cannot write the old patient back (RG-26)."""
    moved: dict[str, int] = {}
    now = timezone.now()
    for rel in patient_relations(Patient):
        model = rel.related_model
        name = rel.field.name
        values: dict[str, Any] = {name: target}
        field_names = {field.name for field in model._meta.concrete_fields}
        if "version" in field_names:
            values["version"] = F("version") + 1
        if "updated_by" in field_names:
            values["updated_by"] = actor
        if "updated_at" in field_names:
            values["updated_at"] = now
        count = model._base_manager.filter(**{name: source}).update(**values)
        if count:
            moved[model._meta.label_lower] = count
    return moved


def merge_patients(
    actor: Any,
    target: Patient,
    source: Patient,
    *,
    target_version: int,
    source_version: int,
    confirm: bool,
) -> Patient:
    """EF-16: everything attached to `source` (appointments, consultations, documents,
    invoices, and any other record pointing to a patient) moves to `target` in one
    transaction; `source` is kept, read only, marked merged into `target`. Audited on both.

    The CIN identifies one person (RG-05): the source's CIN moves to a target without one;
    two different CINs mean the files may not be the same person, so the merge is refused
    until the wrong one is corrected."""
    if not confirm:
        raise BusinessRuleError("merge_not_confirmed", MERGE_NOT_CONFIRMED)
    if target.pk == source.pk:
        raise BusinessRuleError("merge_same_patient", MERGE_SAME)
    try:
        with transaction.atomic():
            locked = {
                p.pk: p
                for p in Patient.objects.select_for_update()
                .filter(pk__in=[target.pk, source.pk])
                .order_by("pk")
            }
            target, source = locked[target.pk], locked[source.pk]
            if target.version != target_version:
                raise StaleVersionError(target)
            if source.version != source_version:
                raise StaleVersionError(source)
            if source.status == PatientStatus.MERGED:
                raise BusinessRuleError("already_merged", MERGE_SOURCE_MERGED)
            if target.status != PatientStatus.ACTIVE:
                raise BusinessRuleError("merge_target_not_active", MERGE_TARGET_NOT_ACTIVE)
            cin = source.cin
            if cin and target.cin and target.cin != cin:
                raise BusinessRuleError("merge_cin_conflict", MERGE_CIN_CONFLICT)
            moved = _move_relations(actor, source, target)
            source = update_with_version(
                source,
                source_version,
                actor,
                audit_action=AuditAction.PATIENT_MERGE,
                status=PatientStatus.MERGED,
                merged_into=target,
                cin=None,  # a merged file holds no CIN: it belongs to the kept one (RG-05)
            )
            details = _merge_details(source, target, moved)
            if cin and not target.cin:
                # Version-checked like any update (RG-26); the change is tracked in the
                # merge event of the kept file, old and new values (D-13).
                update_with_version(target, target_version, actor, cin=cin)
                details["changes"] = diff_changes(model_label(target), {"cin": None}, {"cin": cin})
            log(actor, AuditAction.PATIENT_MERGE, target, AuditResult.SUCCESS, details)
    except IntegrityError as exc:  # e.g. two appointments of the merged files overlap
        raise BusinessRuleError("merge_conflict", MERGE_CONFLICT) from exc
    target.refresh_from_db()
    return target


def _merge_details(source: Patient, target: Patient, moved: Mapping[str, int]) -> dict[str, Any]:
    """Ids, file numbers and counts only: no identity nor clinical content (EF-57)."""
    return {
        "source_id": str(source.pk),
        "source_file_number": source.file_number,
        "target_id": str(target.pk),
        "target_file_number": target.file_number,
        "moved": dict(moved),
    }


# --- Search (EF-14) -------------------------------------------------------------------------

PHONE_LIKE = re.compile(r"^\+?[\d .-]+$")


def search_alternatives(value: str) -> list[list[str]]:
    """Ways to read the typed text; a file matches if all words of one reading appear.

    Words match in any order. Digits with separators ("06 12-34", "2026-00042") are read
    both as typed and as a phone without separators."""
    value = value.strip()
    readings = [value.split()]
    if PHONE_LIKE.match(value) and any(ch.isdigit() for ch in value):
        readings.append([normalize_phone(value)])
    return readings


def _contains_all(words: list[str]) -> Q:
    condition = Q()
    for word in words:
        normalized = Lower(Func(Value(word), function="public.unaccent"))
        condition &= Q(search_text__contains=normalized)
    return condition


def apply_search(queryset: QuerySet[Patient], value: str) -> QuerySet[Patient]:
    """Accent- and case-insensitive (Postgres `unaccent`), served by the trigram index on
    `search_text`, which the database keeps as lower(unaccent(…)) (migration 0002)."""
    condition = Q()
    for words in search_alternatives(value):
        condition |= _contains_all(words)
    return queryset.filter(condition)


def filter_by_patient(queryset: QuerySet[Any], field: str, value: str) -> QuerySet[Any]:
    """Rows of another list (consultations, prescriptions) whose patient, reached by `field`,
    matches the patient search (EF-15): blank → unchanged."""
    if not value.strip():
        return queryset
    return queryset.filter(**{f"{field}__in": apply_search(Patient.objects.all(), value)})
