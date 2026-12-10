"""T-58: the performance dataset of cahier §8.3 (10 000 patients, 50 000 appointments,
30 000 consultations), loaded on top of the demo seed by `make perf-up` (perf database).

Deterministic like the demo seed: `random.Random` with fixed seeds, stable ids. Fixture data
for the load test (ENF-11 to ENF-14), not user events: inserted with `bulk_create`, no audit
rows. The database constraints still apply and hold by construction:

- appointments go to the two demo doctors, back to back inside the opening hours (no doctor
  overlap, RG-08), each doctor with its own pool of patients (no patient overlap, RG-11), on
  past days only, before the demo agenda window (final statuses only, RG-12);
- one finalized consultation per « Terminé » appointment (RG-16: never changed afterwards);
- perf patients are numbered `P-2024-xxxxx` (the demo uses 2025) and the 2024 counter is moved
  past them (RG-07); they gave no reminder consent and have no e-mail (no reminder sent, EF-66).

A second run inserts nothing: every row has a stable id and only the missing ones are added.
"""

import random
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

from django.db import transaction
from django.utils import timezone

from accounts.models import User
from common import seed_data as data
from common.models import YearlyCounter
from common.seed import (
    ADULT_BORN_BEFORE,
    OLDEST_BIRTH,
    PATIENT_COUNTER_KEY,
    YOUNGEST_BIRTH,
    SeedError,
    _holidays,
    _weighted,
    stable_id,
)
from common.seed_agenda import (
    DOCTOR_KEYS,
    DURATIONS,
    HISTORY_DAYS,
    SECRETARY_KEY,
    PlannedSlot,
    _fields,
    _history,
    _intervals,
    lead_time,
    steps_for,
)
from common.seed_consultations import consultation_fields
from consultations.models import Consultation, ConsultationStatus
from patients.models import CoverageOrganism, Patient, PatientStatus, Sex
from scheduling.models import Appointment, AppointmentStatus, AppointmentStatusHistory
from settings_app.models import AppointmentType

S = AppointmentStatus
PATIENTS = 10_000
APPOINTMENTS = 50_000
CONSULTATIONS = 30_000
PERF_YEAR = 2024
FILE_PREFIX = f"P-{PERF_YEAR}-"
CIN_PREFIX = "ZZ"  # RG-06; no demo city uses it, so no CIN collides with a demo file
NO_SHOW_SHARE = 0.375  # of the visits that did not take place: 15 % no-show, 25 % cancelled
BATCH = 2000
MISSING_DEMO = (
    "Données de démonstration absentes ({missing}) : lancez « make perf-up », qui charge "
    "le jeu de démonstration puis le jeu de performance sur la base de performance."
)
TOO_MANY_CONSULTATIONS = (
    "Le nombre de consultations ({consultations}) ne peut pas dépasser le nombre de "
    "rendez-vous ({appointments})."
)


@dataclass
class PerfReport:
    created: dict[str, int] = field(default_factory=dict)

    def add(self, label: str, count: int) -> None:
        self.created[label] = self.created.get(label, 0) + count


def _demo_staff() -> dict[str, User]:
    """The demo doctors and secretary, or a SeedError naming what is missing."""
    emails = {key: f"{local}@{data.DEMO_DOMAIN}" for key, local, *_ in data.STAFF}
    wanted = (*DOCTOR_KEYS, SECRETARY_KEY)
    found = {u.email: u for u in User.objects.filter(email__in=[emails[k] for k in wanted])}
    users = {key: found[emails[key]] for key in wanted if emails[key] in found}
    types = set(AppointmentType.objects.filter(label__in=DURATIONS).values_list("label", flat=True))
    missing = [emails[key] for key in wanted if key not in users]
    missing += [f"type « {label} »" for label in DURATIONS if label not in types]
    if missing:
        raise SeedError(MISSING_DEMO.format(missing=", ".join(missing)))
    return users


def patient_rows(count: int) -> list[dict[str, Any]]:
    """The perf patients, field values only. Pure: the same list at every call."""
    rng = random.Random(f"perf-patients:{PERF_YEAR}")  # noqa: S311 - reproducible fake data
    span = (YOUNGEST_BIRTH - OLDEST_BIRTH).days
    rows = []
    for number in range(1, count + 1):
        sex = rng.choice([Sex.FEMALE, Sex.MALE])
        names = data.FEMALE_FIRST_NAMES if sex == Sex.FEMALE else data.MALE_FIRST_NAMES
        birth_date = OLDEST_BIRTH + timedelta(days=rng.randrange(span + 1))
        city = _weighted(rng, data.CITIES, lambda c, _p, _w: c)
        coverage = _weighted(rng, data.COVERAGE, lambda o, _w: o)
        covered = coverage not in (CoverageOrganism.NONE, CoverageOrganism.OTHER)
        rows.append(
            {
                "number": number,
                "file_number": f"{FILE_PREFIX}{number:05d}",
                "last_name": rng.choice(data.LAST_NAMES),
                "first_name": rng.choice(names),
                "sex": str(sex),
                "birth_date": birth_date,
                # Unique by construction: the number itself (RG-06: 2 letters, 6 digits).
                "cin": f"{CIN_PREFIX}{number:06d}" if birth_date < ADULT_BORN_BEFORE else None,
                "phone": f"0{rng.choice('67')}{rng.randrange(10**8):08d}",
                "address": f"{rng.randrange(1, 160)}, {rng.choice(data.STREETS)}",
                "city": city,
                "coverage_organism": str(coverage),
                "registration_number": f"{rng.randrange(10**9):09d}" if covered else "",
                "reminder_consent": False,
                "status": str(PatientStatus.ACTIVE),
            }
        )
    return rows


def _open_days(last_day: date) -> Iterator[date]:
    """Open days, from `last_day` backwards (closed days and demo holidays skipped)."""
    holidays: set[date] = set()
    for first, last, _reason in _holidays():
        day = first
        while day <= last:
            holidays.add(day)
            day += timedelta(days=1)
    day = last_day
    while True:
        if _intervals(day, holidays):
            yield day
        day -= timedelta(days=1)


def _outcome(index: int, appointments: int, consultations: int, rng: random.Random) -> str:
    """Exactly `consultations` visits took place, spread evenly; the others are no-shows or
    cancellations."""
    if (index + 1) * consultations // appointments != index * consultations // appointments:
        return S.DONE
    return S.NO_SHOW if rng.random() < NO_SHOW_SHARE else S.CANCELLED


def plan_slots(
    appointments: int, consultations: int, patients: int, last_day: date
) -> list[PlannedSlot]:
    """`appointments` past slots, from `last_day` backwards, both demo doctors each day."""
    rng = random.Random(f"perf-agenda:{appointments}")  # noqa: S311 - reproducible fake data
    pools = [
        [n for n in range(1, patients + 1) if n % len(DOCTOR_KEYS) == index]
        for index in range(len(DOCTOR_KEYS))
    ]
    turns = [0] * len(DOCTOR_KEYS)
    slots: list[PlannedSlot] = []
    days = _open_days(last_day)
    while len(slots) < appointments:
        day = next(days)
        for doctor_index, doctor_key in enumerate(DOCTOR_KEYS):
            for open_start, open_end in _intervals(day, set()):
                moment = open_start
                while len(slots) < appointments:
                    label = _weighted(rng, data.TYPE_WEIGHTS, lambda value, _w: value)
                    end = moment + timedelta(minutes=DURATIONS[label])
                    if end > open_end:
                        break
                    pool = pools[doctor_index]
                    number = pool[turns[doctor_index] % len(pool)]
                    turns[doctor_index] += 1
                    index = len(slots)
                    outcome = _outcome(index, appointments, consultations, rng)
                    slots.append(
                        PlannedSlot(
                            key=f"perf:{index}",
                            day=day,
                            doctor_key=doctor_key,
                            patient_number=number,
                            type_label=label,
                            start=moment,
                            end=end,
                            reason=rng.choice(data.REASONS),
                            outcome=outcome,
                            lead=lead_time(f"perf:{index}"),  # own generator (EF-74)
                            confirmed=rng.random() < data.CONFIRMED_SHARE,
                            today_status=outcome,
                            cancel_reason=rng.choice(data.CANCEL_REASONS),
                        )
                    )
                    moment = end
    return slots


def _existing(model: type[Any], ids: Sequence[Any]) -> set[Any]:
    found: set[Any] = set()
    for start in range(0, len(ids), BATCH * 5):
        chunk = ids[start : start + BATCH * 5]
        found.update(model._base_manager.filter(pk__in=chunk).values_list("pk", flat=True))
    return found


def _seed_patients(count: int, report: PerfReport) -> dict[int, Patient]:
    rows = patient_rows(count)
    ids = [stable_id("perf-patient", row["number"]) for row in rows]
    existing = _existing(Patient, ids)
    missing = []
    for pk, row in zip(ids, rows, strict=True):
        if pk in existing:
            continue
        values = dict(row)
        values.pop("number")
        patient = Patient(id=pk, **values)
        patient.clean_fields(exclude=["search_text"])
        missing.append(patient)
    Patient.objects.bulk_create(missing, batch_size=BATCH)
    report.add("patients", len(missing))
    counter, _ = YearlyCounter.objects.get_or_create(
        key=PATIENT_COUNTER_KEY, year=PERF_YEAR, defaults={"last_value": 0}
    )
    if counter.last_value < count:  # RG-07: the sequence never hands out a perf number again
        counter.last_value = count
        counter.save(update_fields=["last_value"])
    return {
        int(p.file_number.rsplit("-", 1)[1]): p
        for p in Patient.objects.filter(pk__in=ids).only("id", "file_number")
    }


def _last_day(reference: date, doctors: list[User]) -> date:
    """The day before both the demo agenda window and any other appointment of the doctors."""
    last = reference - timedelta(days=HISTORY_DAYS + 1)
    earliest = (
        Appointment.objects.filter(doctor__in=doctors)
        .exclude(patient__file_number__startswith=FILE_PREFIX)
        .order_by("start")
        .values_list("start", flat=True)
        .first()
    )
    if earliest is not None:
        last = min(last, timezone.localtime(earliest).date() - timedelta(days=1))
    return last


def run_seed_perf(
    reference: date | None = None,
    *,
    patients: int = PATIENTS,
    appointments: int = APPOINTMENTS,
    consultations: int = CONSULTATIONS,
) -> PerfReport:
    """Load the missing rows of the perf dataset in one transaction (all or nothing)."""
    if consultations > appointments:
        raise SeedError(
            TOO_MANY_CONSULTATIONS.format(consultations=consultations, appointments=appointments)
        )
    report = PerfReport()
    with transaction.atomic():
        users = _demo_staff()
        numbered = _seed_patients(patients, report)
        types = {t.label: t for t in AppointmentType.objects.filter(label__in=DURATIONS)}
        doctors = [users[key] for key in DOCTOR_KEYS]
        reference = reference or timezone.localdate()
        slots = plan_slots(appointments, consultations, patients, _last_day(reference, doctors))
        ids = [stable_id("appointment", slot.key) for slot in slots]
        existing = _existing(Appointment, ids)
        secretary = users[SECRETARY_KEY]
        created: list[tuple[Appointment, PlannedSlot]] = []
        history: list[AppointmentStatusHistory] = []
        for pk, slot in zip(ids, slots, strict=True):
            if pk in existing:
                continue
            steps = steps_for(slot, slot.outcome, reference)
            appointment = Appointment(
                id=pk,
                patient=numbered[slot.patient_number],
                doctor=users[slot.doctor_key],
                type=types[slot.type_label],
                start=slot.start,
                end=slot.end,
                reason=slot.reason,
                created_by=secretary,
                updated_by=secretary,
                **_fields(slot, slot.outcome, steps),
            )
            created.append((appointment, slot))
            history.extend(_history(appointment, steps, "", users))
        Appointment.objects.bulk_create([a for a, _ in created], batch_size=BATCH)
        AppointmentStatusHistory.objects.bulk_create(history, batch_size=BATCH * 2)
        report.add("rendez-vous", len(created))
        report.add("étapes de statut", len(history))
        _seed_consultations(ids, slots, report)
    return report


def _seed_consultations(ids: list[Any], slots: list[PlannedSlot], report: PerfReport) -> None:
    done = [pk for pk, slot in zip(ids, slots, strict=True) if slot.outcome == S.DONE]
    numbers = {pk: slot.patient_number for pk, slot in zip(ids, slots, strict=True)}
    seeded = _existing(Consultation, [stable_id("consultation", str(pk)) for pk in done])
    missing = []
    for start in range(0, len(done), BATCH):
        chunk = done[start : start + BATCH]
        for appointment in Appointment.objects.filter(pk__in=chunk).select_related(
            "patient", "doctor"
        ):
            pk = stable_id("consultation", str(appointment.pk))
            if pk in seeded:
                continue
            missing.append(
                Consultation(
                    id=pk,
                    patient=appointment.patient,
                    doctor=appointment.doctor,
                    appointment=appointment,
                    date=appointment.called_at or appointment.start,
                    status=ConsultationStatus.FINALIZED,
                    finalized_at=appointment.end,
                    created_by=appointment.doctor,
                    updated_by=appointment.doctor,
                    **consultation_fields(appointment, numbers[appointment.pk]),
                )
            )
    Consultation.objects.bulk_create(missing, batch_size=BATCH)
    report.add("consultations", len(missing))
