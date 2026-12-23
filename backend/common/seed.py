"""Deterministic demo data (T-25, Annexe B): `manage.py seed`, run by `make seed`.

Same result at every run:
- every row has a fixed id (uuid5 of a stable key) or a natural key (e-mail, code, weekday);
- patients come from `random.Random(SEED)` over fixed lists, with fixed dates (never « today »);
  the agenda is relative to the reference day `SEED_TODAY` (D-49);
- a row is written only when it differs from its seed values. A second run changes nothing
  (not even `version` or `updated_at`); a demo row edited by hand is put back, through
  `update_with_version` (RG-26). Rows created by users are never touched nor deleted (RG-27).

Demo passwords come from the environment (`DEMO_PASSWORD`, Annexe B: never in the code).
Appointments (`common.seed_agenda`, T-26) are relative to `SEED_TODAY` (D-49); everything else
uses fixed dates. Antecedents and allergies come from `common.seed_records` (T-29), the
finalized consultations of the past visits from `common.seed_consultations` (T-31), the
medication catalog and validated prescriptions from `common.seed_prescriptions` (T-37), the
invoices, payments, credit notes and refunds from `common.seed_billing` (T-45).
"""

import importlib
import random
import unicodedata
import uuid
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from django.contrib.auth import password_validation
from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from accounts.models import Role, User
from accounts.validators import PasswordHistoryValidator
from common import seed_data as data
from common.locking import update_with_version
from common.models import BaseModel, YearlyCounter
from patients.models import CoverageOrganism, Patient, PatientStatus, Sex
from settings_app.models import (
    Act,
    AppointmentType,
    ClinicSettings,
    Closure,
    ClosureKind,
    DoctorProfile,
    OpeningHours,
    ReimbursementRule,
)

SEED = 2025
NAMESPACE = uuid.UUID("6b1f3c2e-4d5a-4e8b-9c0d-1a2b3c4d5e6f")
PATIENT_COUNT = 200
# Demo files are numbered in 2025 (registered before the demo period): no clash with the files
# users create, which are numbered in the current year (RG-07).
PATIENT_YEAR = 2025
PATIENT_COUNTER_KEY = "patient"
OLDEST_BIRTH = date(1938, 1, 1)
YOUNGEST_BIRTH = date(2024, 6, 30)
ADULT_BORN_BEFORE = date(2008, 1, 1)
ARCHIVED_NUMBERS = (197, 198)
# Patient 200 has the identity of patient 23 without a CIN: a suspected duplicate (RG-05).
DUPLICATE_OF = {200: 23}

ENV_NOT_SET = (
    "La variable d’environnement DEMO_PASSWORD est vide : renseignez-la dans .env "
    "(voir .env.example et le README)."
)


class SeedError(Exception):
    """The seed cannot run (missing or weak demo password)."""


def stable_id(kind: str, key: str | int) -> uuid.UUID:
    return uuid.uuid5(NAMESPACE, f"{kind}:{key}")


@dataclass
class SeedReport:
    created: dict[str, int] = field(default_factory=dict)
    updated: dict[str, int] = field(default_factory=dict)
    skipped: list[str] = field(default_factory=list)
    #: `--reset`: test accounts deleted or deactivated (`common.seed_purge`).
    purged: dict[str, int] = field(default_factory=dict)

    def count(self, label: str, *, created: bool, changed: bool) -> None:
        if created:
            self.created[label] = self.created.get(label, 0) + 1
        elif changed:
            self.updated[label] = self.updated.get(label, 0) + 1

    @property
    def changed(self) -> bool:
        return bool(self.created or self.updated or self.purged)


def _sync[M: BaseModel](
    model: type[M],
    report: SeedReport,
    label: str,
    *,
    lookup: dict[str, Any],
    values: dict[str, Any],
    new_id: uuid.UUID | None = None,
) -> M:
    """Create the row, or put back the seed values that differ. Unchanged rows are not written."""
    instance = model._base_manager.filter(**lookup).first()
    if instance is None:
        instance = model(**lookup, **values)
        if new_id is not None:
            instance.pk = new_id
        instance.full_clean(exclude=["password"])  # set right after, hashed
        instance.save()
        report.count(label, created=True, changed=True)
        return instance
    changes = {name: value for name, value in values.items() if getattr(instance, name) != value}
    if changes:
        instance = update_with_version(instance, instance.version, None, **changes)
    report.count(label, created=False, changed=bool(changes))
    return instance


# --- Accounts ------------------------------------------------------------------------------


def check_demo_password(password: str | None) -> str:
    """RG-03 rules except the history: re-seeding resets a demo password changed meanwhile."""
    if not password:
        raise SeedError(ENV_NOT_SET)
    validators = [
        validator
        for validator in password_validation.get_default_password_validators()
        if not isinstance(validator, PasswordHistoryValidator)
    ]
    try:
        password_validation.validate_password(password, password_validators=validators)
    except ValidationError as error:
        raise SeedError("DEMO_PASSWORD refusé : " + " ".join(error.messages)) from error
    return password


def _reset_password(user: User, password: str) -> User:
    """Like a password reset (D-45): under a row lock, `version` bumped, history recorded
    (D-34) by `User.save`."""
    with transaction.atomic():
        row = User.objects.select_for_update().get(pk=user.pk)
        row.set_password(password)
        row.version += 1
        row.updated_by = None
        row.save()
    return row


def seed_staff(password: str, report: SeedReport) -> dict[str, User]:
    users: dict[str, User] = {}
    for key, local_part, first_name, last_name, role, phone, _inpe in data.STAFF:
        user = _sync(
            User,
            report,
            "comptes",
            lookup={"email": f"{local_part}@{data.DEMO_DOMAIN}"},
            values={
                "first_name": first_name,
                "last_name": last_name,
                "roles": [role],
                "phone": phone,
                "is_active": True,
                "must_change_password": False,
                "failed_login_attempts": 0,
                "locked_until": None,
                "failed_login_first_at": None,
            },
            new_id=stable_id("user", key),
        )
        if not user.has_usable_password() or not user.check_password(password):
            user = _reset_password(user, password)
        users[key] = user
    return users


# --- Clinic settings (EF-45, EF-60, EF-61, D-09) -------------------------------------------


def _holidays() -> list[tuple[date, date, str]]:
    """The Moroccan holidays preloaded by settings_app 0002 (single source of the dates)."""
    module = importlib.import_module("settings_app.migrations.0002_preload_settings_and_holidays")
    rows: list[tuple[date, date, str]] = module.holidays()
    return rows


def seed_settings(users: dict[str, User], report: SeedReport) -> None:
    _sync(
        ClinicSettings,
        report,
        "paramètres",
        lookup={"singleton": True},
        values=dict(data.CLINIC),
        new_id=stable_id("settings", "clinic"),
    )
    for weekday in range(7):
        hours = data.OPENING_HOURS.get(weekday)
        start, end, break_start, break_end = hours or (None, None, None, None)
        _sync(
            OpeningHours,
            report,
            "horaires",
            lookup={"weekday": weekday},
            values={
                "is_open": hours is not None,
                "start": start,
                "end": end,
                "break_start": break_start,
                "break_end": break_end,
            },
            new_id=stable_id("hours", weekday),
        )
    acts: dict[str, Act] = {}
    for code, label, price in data.ACTS:
        acts[code] = _sync(
            Act,
            report,
            "actes",
            lookup={"code": code},
            values={"label": label, "price": price, "is_active": True},
            new_id=stable_id("act", code),
        )
    for code, base in data.REIMBURSEMENT_BASES.items():
        for organism, (rate, ald_rate) in data.REIMBURSEMENT_RATES.items():
            _sync(
                ReimbursementRule,
                report,
                "règles de remboursement",
                lookup={"act": acts[code], "organism": organism},
                values={
                    "base": base,
                    "rate": rate if base else Decimal("0.00"),
                    "ald_rate": ald_rate if base else Decimal("0.00"),
                    "to_verify": True,
                    "is_active": True,
                },
                new_id=stable_id("reimbursement-rule", f"{code}:{organism}"),
            )
    for label, duration, color, act_code in data.APPOINTMENT_TYPES:
        _sync(
            AppointmentType,
            report,
            "types de rendez-vous",
            lookup={"label": label},
            values={
                "default_duration": duration,
                "color": color,
                "default_act": acts[act_code],
                "is_active": True,
            },
            new_id=stable_id("appointment-type", label),
        )
    for key, *_rest, inpe in data.STAFF:
        if inpe:
            _sync(
                DoctorProfile,
                report,
                "profils médecin",
                lookup={"user": users[key]},
                values={"inpe": inpe},
                new_id=stable_id("doctor-profile", key),
            )
    # EF-60: the holidays are preloaded by the migration. A year that has none at all (deleted
    # database rows restored without it, for instance) gets them back; a year that has some is
    # left alone: a date corrected or cancelled by the Responsable is a real decision.
    rows = _holidays()
    holidays = Closure.objects.filter(kind=ClosureKind.HOLIDAY, doctor=None)
    missing_years = sorted(
        {first_day.year for first_day, _last_day, _reason in rows}
        - set(holidays.values_list("start_date__year", flat=True))
    )
    for first_day, last_day, reason in rows:
        if first_day.year in missing_years:
            _sync(
                Closure,
                report,
                "jours fériés",
                lookup={"kind": ClosureKind.HOLIDAY, "doctor": None, "start_date": first_day},
                values={"end_date": last_day, "reason": reason, "is_active": True},
                new_id=stable_id("holiday", first_day.isoformat()),
            )


# --- Patients (EF-12) ----------------------------------------------------------------------


def _ascii(value: str) -> str:
    plain = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    return "".join(ch for ch in plain.lower() if ch.isalnum())


def _weighted[T](rng: random.Random, rows: Sequence[tuple[Any, ...]], pick: Callable[..., T]) -> T:
    row = rng.choices(rows, weights=[r[-1] for r in rows])[0]
    return pick(*row)


def patient_rows() -> list[dict[str, Any]]:
    """The 200 demo patients, field values only. Pure: the same list at every call."""
    rng = random.Random(SEED)  # noqa: S311 - reproducible fake data, not a secret
    span = (YOUNGEST_BIRTH - OLDEST_BIRTH).days
    phones: set[str] = set()
    cins: set[str] = set()
    rows: list[dict[str, Any]] = []

    def unique(taken: set[str], make: Callable[[], str]) -> str:
        value = make()
        while value in taken:
            value = make()
        taken.add(value)
        return value

    def phone() -> str:
        return unique(phones, lambda: f"0{rng.choice('67')}{rng.randrange(10**8):08d}")

    def cin_for(prefix: str) -> str:  # RG-06: 1 or 2 letters, then (here) 6 digits
        return unique(cins, lambda: f"{prefix}{rng.randrange(10**6):06d}")

    for number in range(1, PATIENT_COUNT + 1):
        sex = rng.choice([Sex.FEMALE, Sex.MALE])
        names = data.FEMALE_FIRST_NAMES if sex == Sex.FEMALE else data.MALE_FIRST_NAMES
        first_name = rng.choice(names)
        last_name = rng.choice(data.LAST_NAMES)
        birth_date = OLDEST_BIRTH + timedelta(days=rng.randrange(span + 1))
        city, prefixes = _weighted(rng, data.CITIES, lambda c, p, _w: (c, p))
        adult = birth_date < ADULT_BORN_BEFORE
        cin = None
        if adult and rng.random() < 0.9:
            cin = cin_for(rng.choice(prefixes))
        coverage = _weighted(rng, data.COVERAGE, lambda o, _w: o)
        covered = coverage != CoverageOrganism.NONE
        email = ""
        if adult and rng.random() < 0.4:
            email = f"{_ascii(first_name)}.{_ascii(last_name)}{number}@{data.PATIENT_EMAIL_DOMAIN}"
        contact_name, contact_phone = "", ""
        if rng.random() < 0.7:
            contact_name = f"{rng.choice(data.FEMALE_FIRST_NAMES + data.MALE_FIRST_NAMES)} "
            contact_name += last_name if rng.random() < 0.6 else rng.choice(data.LAST_NAMES)
            contact_phone = phone()
        rows.append(
            {
                "number": number,
                "file_number": f"P-{PATIENT_YEAR}-{number:05d}",
                "last_name": last_name,
                "first_name": first_name,
                "sex": str(sex),
                "birth_date": birth_date,
                "cin": cin,
                "phone": phone(),
                "email": email,
                "address": f"{rng.randrange(1, 160)}, {rng.choice(data.STREETS)}",
                "city": city,
                "emergency_contact_name": contact_name,
                "emergency_contact_phone": contact_phone,
                "coverage_organism": str(coverage),
                "registration_number": (
                    f"{rng.randrange(10**9):09d}" if covered and coverage != "OTHER" else ""
                ),
                "is_ald": covered and rng.random() < 0.08,
                "reminder_consent": rng.random() < 0.65,
                "status": str(
                    PatientStatus.ARCHIVED if number in ARCHIVED_NUMBERS else PatientStatus.ACTIVE
                ),
            }
        )
    for number, original in DUPLICATE_OF.items():
        twin, source = rows[number - 1], rows[original - 1]
        twin.update(
            last_name=source["last_name"],
            first_name=source["first_name"],
            sex=source["sex"],
            birth_date=source["birth_date"],
            cin=None,
            email="",
            emergency_contact_name="",
            emergency_contact_phone="",
        )
    return rows


def seed_patients(report: SeedReport) -> None:
    """Missing files are inserted in one statement (after the RG-06 field checks; the database
    constraints still apply), existing ones are put back to their seed values one by one."""
    rows = patient_rows()
    seeded = Patient.objects.filter(file_number__in=[r["file_number"] for r in rows])
    existing = {patient.file_number: patient for patient in seeded}
    merge_targets = set(
        seeded.filter(merged_sources__isnull=False).values_list("file_number", flat=True)
    )
    missing: list[Patient] = []
    for row in rows:
        values = dict(row)
        number = values.pop("number")
        file_number = values.pop("file_number")
        patient = existing.get(file_number)
        if patient is None:
            patient = Patient(id=stable_id("patient", number), file_number=file_number, **values)
            patient.clean_fields(exclude=["search_text"])
            missing.append(patient)
        elif patient.status == PatientStatus.MERGED:
            # EF-16: a merge is final (the CIN moved to the kept file); leave it as it is.
            report.skipped.append(f"{file_number} (fusionné)")
        elif file_number in merge_targets:
            # The kept file of a merge may carry data of the merged one (its CIN): keep it.
            report.skipped.append(f"{file_number} (fiche conservée d’une fusion)")
        else:
            changes = {
                name: value for name, value in values.items() if getattr(patient, name) != value
            }
            if changes:
                update_with_version(patient, patient.version, None, **changes)
            report.count("patients", created=False, changed=bool(changes))
    Patient.objects.bulk_create(missing)
    for _patient in missing:
        report.count("patients", created=True, changed=True)
    # RG-07: the yearly sequence never hands out a demo number again.
    counter, _ = YearlyCounter.objects.get_or_create(
        key=PATIENT_COUNTER_KEY, year=PATIENT_YEAR, defaults={"last_value": 0}
    )
    if counter.last_value < PATIENT_COUNT:
        counter.last_value = PATIENT_COUNT
        counter.save(update_fields=["last_value"])


# --- Entry point ---------------------------------------------------------------------------


def run_seed(password: str | None, today: date | None = None, *, reset: bool = False) -> SeedReport:
    """Load or refresh the demo data in one transaction (all or nothing).

    `today` is the agenda's reference day (D-49, `SEED_TODAY`); default: today in
    Africa/Casablanca. With `reset` (`make seed`), the leftover test accounts are purged right
    after the staff accounts (`common.seed_purge`: deleted when nothing refers to them, else
    deactivated, RG-27/RG-28)."""
    from common.seed_agenda import seed_appointments
    from common.seed_billing import seed_billing
    from common.seed_consultations import seed_consultations
    from common.seed_prescriptions import seed_prescriptions
    from common.seed_purge import purge_test_accounts
    from common.seed_records import seed_records

    password = check_demo_password(password)
    report = SeedReport()
    with transaction.atomic():
        users = seed_staff(password, report)
        if reset:  # after the staff: admin@ is active, so a test admin can be deactivated
            purged = purge_test_accounts()
            for label, emails in (
                ("comptes de test supprimés", purged.deleted),
                ("comptes de test désactivés", purged.deactivated),
            ):
                if emails:
                    report.purged[label] = len(emails)
        seed_settings(users, report)
        seed_patients(report)
        seed_records(report)
        reference = today or timezone.localdate()
        seed_appointments(users, reference, report)
        seed_consultations(reference, report)
        seed_prescriptions(reference, report)
        seed_billing(users, reference, report)
    return report


def parse_seed_today(value: str | None) -> date | None:
    """`SEED_TODAY` (AAAA-MM-JJ) from the environment; empty means today (D-49)."""
    if not value:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError as error:
        raise SeedError(
            f"SEED_TODAY doit être une date AAAA-MM-JJ (valeur reçue : {value!r})."
        ) from error


def demo_accounts() -> list[tuple[str, str]]:
    """(e-mail, role label) of the demo accounts, for the command output and the README."""
    return [
        (f"{local_part}@{data.DEMO_DOMAIN}", Role(role).label)
        for _key, local_part, _first, _last, role, _phone, _inpe in data.STAFF
    ]
