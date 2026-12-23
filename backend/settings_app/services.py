"""Clinic settings services (EF-45, EF-60 → EF-62, RG-26, RG-27, D-09).

Views stay thin: every write goes through these functions, version-checked through
`common.locking.update_with_version` (RG-26).
"""

from datetime import time
from typing import Any

from django.db import IntegrityError, transaction
from django.db.models import ProtectedError, RestrictedError

from accounts.models import Role, User
from common.errors import BusinessRuleError, ConflictError
from common.locking import StaleVersionError, update_with_version
from settings_app.models import (
    Act,
    AppointmentType,
    ClinicSettings,
    Closure,
    DoctorProfile,
    OpeningHours,
    ReimbursementRule,
)

ACT_IN_USE = (
    "Cet acte est déjà utilisé : il ne peut pas être supprimé. Désactivez-le pour ne plus le "
    "proposer."
)
NOT_A_DOCTOR = "Choisissez un médecin du cabinet."
CLOSURE_CANCELLED = "Cette fermeture est annulée : elle ne peut plus être modifiée."
WEEK_INCOMPLETE = "Les horaires doivent être envoyés pour les 7 jours de la semaine."
END_AFTER_START = "L’heure de fin doit être après l’heure de début."
BREAK_INSIDE = "La pause doit se situer entre l’heure d’ouverture et l’heure de fermeture."
BREAK_END_AFTER_START = "La fin de la pause doit être après son début."
BREAK_BOTH = "Indiquez le début et la fin de la pause, ou aucune des deux."
HOURS_REQUIRED = "Indiquez l’heure d’ouverture et l’heure de fermeture."
STALE_PROFILE = "version"


def _stamp(actor: Any) -> Any:
    return actor if getattr(actor, "is_authenticated", False) else None


# --- Clinic (EF-62) --------------------------------------------------------------------------


def get_clinic() -> ClinicSettings:
    clinic = ClinicSettings.objects.first()
    if clinic is None:  # the row is created by migration 0002; recreated if ever missing
        clinic = ClinicSettings.objects.create(name="Cabinet médical")
    return clinic


def _image_changes(field: str, data: dict[str, Any]) -> dict[str, Any]:
    """`logo` / `signature` / `stamp` changes: a new image wins over `remove_<field>`."""
    upload = data.pop(field, None)
    remove = data.pop(f"remove_{field}", False)
    if upload is not None:
        content, media_type = upload
        return {field: content, f"{field}_type": media_type}
    if remove:
        return {field: None, f"{field}_type": ""}
    return {}


def update_clinic(actor: User, version: int, **data: Any) -> ClinicSettings:
    changes: dict[str, Any] = {**data}
    changes.update(_image_changes("logo", changes))
    return update_with_version(get_clinic(), version, actor, **changes)


# --- Opening hours (EF-60) -------------------------------------------------------------------


def week() -> list[OpeningHours]:
    existing = {row.weekday: row for row in OpeningHours.objects.all()}
    for weekday in range(7):
        if weekday not in existing:  # created by migration 0002; recreated if ever missing
            existing[weekday] = OpeningHours.objects.create(weekday=weekday)
    return [existing[weekday] for weekday in range(7)]


def day_errors(day: dict[str, Any]) -> dict[str, list[str]]:
    """Field errors of one day (§11 « Fin > début », break inside the hours)."""
    if not day.get("is_open"):
        return {}
    start: time | None = day.get("start")
    end: time | None = day.get("end")
    break_start: time | None = day.get("break_start")
    break_end: time | None = day.get("break_end")
    errors: dict[str, list[str]] = {}
    if start is None:
        errors["start"] = [HOURS_REQUIRED]
    if end is None:
        errors["end"] = [HOURS_REQUIRED]
    if start is not None and end is not None and end <= start:
        errors["end"] = [END_AFTER_START]
    if errors:
        return errors  # the break is checked against valid hours only
    if (break_start is None) != (break_end is None):
        errors["break_start" if break_start is None else "break_end"] = [BREAK_BOTH]
    elif break_start is not None and break_end is not None:
        if break_end <= break_start:
            errors["break_end"] = [BREAK_END_AFTER_START]
        elif start is not None and end is not None and not (start < break_start < break_end < end):
            errors["break_start"] = [BREAK_INSIDE]
    return errors


def update_week(actor: User, days: list[dict[str, Any]]) -> list[OpeningHours]:
    """Replace the 7 days at once (all or nothing); each day carries its own version."""
    if sorted(day["weekday"] for day in days) != list(range(7)):
        raise BusinessRuleError("week_incomplete", WEEK_INCOMPLETE)
    rows = {row.weekday: row for row in week()}
    with transaction.atomic():
        for day in sorted(days, key=lambda item: item["weekday"]):
            is_open = bool(day.get("is_open"))
            update_with_version(
                rows[day["weekday"]],
                day["version"],
                actor,
                is_open=is_open,
                start=day.get("start") if is_open else None,
                end=day.get("end") if is_open else None,
                break_start=day.get("break_start") if is_open else None,
                break_end=day.get("break_end") if is_open else None,
            )
    return week()


# --- Closures (EF-60, RG-27) -----------------------------------------------------------------


def _check_doctor(doctor: User | None) -> None:
    if doctor is not None and not doctor.has_role(Role.MEDECIN):
        raise BusinessRuleError("not_a_doctor", NOT_A_DOCTOR, fields={"doctor": [NOT_A_DOCTOR]})


def create_closure(actor: User, **data: Any) -> Closure:
    _check_doctor(data.get("doctor"))
    return Closure.objects.create(created_by=_stamp(actor), updated_by=_stamp(actor), **data)


def update_closure(actor: User, closure: Closure, version: int, **data: Any) -> Closure:
    """A cancelled closure is history (RG-27): it is not edited any more."""
    if not closure.is_active:
        raise BusinessRuleError("closure_cancelled", CLOSURE_CANCELLED)
    if "doctor" in data:
        _check_doctor(data["doctor"])
    return update_with_version(closure, version, actor, **data)


def cancel_closure(actor: User, closure: Closure, version: int) -> Closure:
    """A closure entered by mistake or a leave called off is cancelled, never deleted."""
    return update_with_version(closure, version, actor, is_active=False)


# --- Appointment types (EF-61) and acts (EF-45) ----------------------------------------------


def create_appointment_type(actor: User, **data: Any) -> AppointmentType:
    return AppointmentType.objects.create(
        created_by=_stamp(actor), updated_by=_stamp(actor), **data
    )


def update_appointment_type(
    actor: User, appointment_type: AppointmentType, version: int, **data: Any
) -> AppointmentType:
    return update_with_version(appointment_type, version, actor, **data)


def create_act(actor: User, **data: Any) -> Act:
    return Act.objects.create(created_by=_stamp(actor), updated_by=_stamp(actor), **data)


def update_act(actor: User, act: Act, version: int, **data: Any) -> Act:
    return update_with_version(act, version, actor, **data)


def delete_act(actor: User, act: Act) -> None:
    """EF-45: an act that is used (by an appointment type now, by invoice lines from T-40 —
    any PROTECT reference) is not deleted; the client is told to deactivate it."""
    try:
        with transaction.atomic():
            act.delete()
    except (ProtectedError, RestrictedError) as exc:
        raise ConflictError("act_in_use", ACT_IN_USE) from exc


# --- Reimbursement rules (EF-64, D-60) --------------------------------------------------------


DUPLICATE_RULE = "Une règle existe déjà pour cet acte et cet organisme : modifiez-la."


def _duplicate() -> BusinessRuleError:
    """Two writers raced past the serializer's check: the unique constraint decided."""
    return BusinessRuleError(
        "duplicate_rule", DUPLICATE_RULE, fields={"organism": [DUPLICATE_RULE]}
    )


def create_rule(actor: User, **data: Any) -> ReimbursementRule:
    try:
        with transaction.atomic():
            return ReimbursementRule.objects.create(
                created_by=_stamp(actor), updated_by=_stamp(actor), **data
            )
    except IntegrityError as exc:
        raise _duplicate() from exc


def update_rule(
    actor: User, rule: ReimbursementRule, version: int, **data: Any
) -> ReimbursementRule:
    """Version-checked (RG-26). A rule is deactivated, never deleted (RG-27)."""
    try:
        with transaction.atomic():
            return update_with_version(rule, version, actor, **data)
    except IntegrityError as exc:
        raise _duplicate() from exc


# --- Doctor profiles (D-09, EF-62) -----------------------------------------------------------


def doctors() -> Any:
    return (
        User.objects.filter(roles__contains=[Role.MEDECIN])
        .select_related("doctor_profile")
        .order_by("last_name", "first_name", "email")
    )


def save_doctor_profile(
    actor: User, doctor: User, version: int | None, **data: Any
) -> DoctorProfile:
    """Create the profile on the first save, then update it version-checked (RG-26)."""
    changes: dict[str, Any] = {**data}
    for field in ("signature", "stamp"):
        changes.update(_image_changes(field, changes))
    profile = DoctorProfile.objects.filter(user=doctor).first()
    if profile is None:
        try:
            with transaction.atomic():
                return DoctorProfile.objects.create(
                    user=doctor, created_by=_stamp(actor), updated_by=_stamp(actor), **changes
                )
        except IntegrityError:
            # Someone created it between our read and our write: their version wins.
            raise StaleVersionError(DoctorProfile.objects.get(user=doctor)) from None
    if version is None:
        raise BusinessRuleError(
            "version_required",
            "La version du profil est obligatoire.",
            fields={STALE_PROFILE: ["Ce champ est obligatoire."]},
        )
    return update_with_version(profile, version, actor, **changes)
