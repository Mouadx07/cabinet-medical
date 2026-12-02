"""Demo appointments for `manage.py seed` (T-26, Annexe B « 3 mois d’historique », D-49).

The agenda is relative to a reference day, `SEED_TODAY` (default: today in Africa/Casablanca):

- the 90 days before it hold final statuses only (Terminé, Absent, Annulé — RG-12);
- the reference day itself is a waiting-room mix (Terminé, En consultation, Arrivé, Confirmé,
  a few Annulé);
- the next 30 days are Planifié or Confirmé.

Determinism: which slots exist, their patient, type, reason and outcome depend only on the day
and the doctor (`random.Random` seeded with both), never on the reference day; only the status
does. So the same `SEED_TODAY` gives the same data, and a later `SEED_TODAY` moves each
appointment forward along its §6.7 path (its history only grows). Each status history is
written as the services would have written it.

User changes are kept (RG-27): an appointment moved, edited or given another status by a user
is left as it is, and a demo slot that collides with a user's appointment is not created.
"""

import random
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Any

from django.db import IntegrityError, transaction
from django.utils import timezone

from accounts.models import User
from common import seed_data as data
from common.locking import update_with_version
from patients.models import Patient, PatientStatus
from scheduling.models import Appointment, AppointmentStatus, AppointmentStatusHistory
from settings_app.models import AppointmentType

S = AppointmentStatus
HISTORY_DAYS = 90
FUTURE_DAYS = 30
DOCTOR_KEYS = ("medecin-1", "medecin-2")
FIRST_PATIENT, LAST_PATIENT = 1, 196  # active demo files (197-198 archived, 200 a duplicate)
SECRETARY_KEY = "secretaire"
DURATIONS = {label: duration for label, duration, _color, _act in data.APPOINTMENT_TYPES}

# Steps an appointment went through to reach each status (cahier §6.7).
PATHS: dict[str, tuple[str, ...]] = {
    S.SCHEDULED: (S.SCHEDULED,),
    S.CONFIRMED: (S.SCHEDULED, S.CONFIRMED),
    S.ARRIVED: (S.SCHEDULED, S.CONFIRMED, S.ARRIVED),
    S.IN_CONSULTATION: (S.SCHEDULED, S.CONFIRMED, S.ARRIVED, S.IN_CONSULTATION),
    S.DONE: (S.SCHEDULED, S.CONFIRMED, S.ARRIVED, S.IN_CONSULTATION, S.DONE),
    S.NO_SHOW: (S.SCHEDULED, S.CONFIRMED, S.NO_SHOW),
}


@dataclass(frozen=True)
class PlannedSlot:
    key: str
    day: date
    doctor_key: str
    patient_number: int
    type_label: str
    start: datetime
    end: datetime
    reason: str
    outcome: str  # status once the day is past: done, no_show or cancelled
    confirmed: bool  # confirmed before the day
    today_status: str  # status on the reference day
    cancel_reason: str


def _aware(day: date, moment: time) -> datetime:
    return timezone.make_aware(datetime.combine(day, moment), timezone.get_current_timezone())


def _intervals(day: date, holidays: set[date]) -> list[tuple[datetime, datetime]]:
    hours = data.OPENING_HOURS.get(day.weekday())
    if hours is None or day in holidays:
        return []
    start, end, break_start, break_end = hours
    if break_start is None or break_end is None:
        return [(_aware(day, start), _aware(day, end))]
    return [
        (_aware(day, start), _aware(day, break_start)),
        (_aware(day, break_end), _aware(day, end)),
    ]


def _weighted(rng: random.Random, rows: list[tuple[Any, int]]) -> Any:
    return rng.choices([value for value, _ in rows], weights=[w for _, w in rows])[0]


def plan_day(day: date, doctor_index: int, holidays: set[date]) -> list[PlannedSlot]:
    """The demo appointments of one doctor on one day; a function of (day, doctor) only."""
    doctor_key = DOCTOR_KEYS[doctor_index]
    rng = random.Random(f"agenda:{day.isoformat()}:{doctor_key}")  # noqa: S311 - fake data
    # Disjoint patient pools: two doctors never share a patient at the same time (RG-11).
    pool = [n for n in range(FIRST_PATIENT, LAST_PATIENT + 1) if n % 2 == doctor_index]
    drafts: list[dict[str, Any]] = []
    for open_start, open_end in _intervals(day, holidays):
        moment = open_start
        while True:
            label = _weighted(rng, data.TYPE_WEIGHTS)
            length = timedelta(minutes=DURATIONS[label])
            if moment + length > open_end:
                break
            if rng.random() < data.BOOKING_RATE:
                drafts.append(
                    {
                        "patient_number": rng.choice(pool),
                        "type_label": label,
                        "start": moment,
                        "end": moment + length,
                        "reason": rng.choice(data.REASONS),
                        "outcome": _weighted(rng, data.OUTCOMES),
                        "confirmed": rng.random() < data.CONFIRMED_SHARE,
                        "cancel_reason": rng.choice(data.CANCEL_REASONS),
                    }
                )
                moment += length
            else:
                moment += timedelta(minutes=rng.choice(data.GAPS))
    # The waiting-room mix of the reference day, by order of the day's visits.
    kept = [d for d in drafts if d["outcome"] != S.CANCELLED]
    seen = round(len(kept) * data.TODAY_DONE_SHARE)
    for position, draft in enumerate(kept):
        if position < seen:
            draft["today_status"] = S.DONE
        elif position == seen:
            draft["today_status"] = S.IN_CONSULTATION
        elif position <= seen + data.TODAY_ARRIVED:
            draft["today_status"] = S.ARRIVED
        else:
            draft["today_status"] = S.CONFIRMED
            continue
        draft["outcome"] = S.DONE  # seen on the day: the visit took place
    slots = []
    for index, draft in enumerate(drafts):
        draft.setdefault("today_status", S.CANCELLED)
        slots.append(
            PlannedSlot(
                key=f"{day.isoformat()}:{doctor_key}:{index}",
                day=day,
                doctor_key=doctor_key,
                **draft,
            )
        )
    return slots


def status_on(slot: PlannedSlot, reference: date) -> str:
    if slot.day < reference:
        return slot.outcome
    if slot.day == reference:
        return slot.today_status
    return S.CONFIRMED if slot.confirmed else S.SCHEDULED


def path_to(slot: PlannedSlot, status: str) -> tuple[str, ...]:
    if status == S.CANCELLED:
        before = (S.SCHEDULED, S.CONFIRMED) if slot.confirmed else (S.SCHEDULED,)
        return (*before, S.CANCELLED)
    return PATHS[status]


@dataclass(frozen=True)
class Step:
    to_status: str
    at: datetime
    by_doctor: bool


def steps_for(slot: PlannedSlot, status: str, reference: date) -> list[Step]:
    """Each transition with its time: booking and confirmation never after the reference day
    starts (they had happened by then), the rest at the visit's own time."""
    morning = _aware(reference, time.min)
    times: dict[str, datetime] = {
        S.SCHEDULED: min(slot.start - timedelta(days=10), morning - timedelta(hours=2)),
        S.CONFIRMED: min(slot.start - timedelta(days=1), morning - timedelta(hours=1)),
        S.CANCELLED: slot.start - timedelta(hours=12),
        S.ARRIVED: slot.start - timedelta(minutes=10),
        S.IN_CONSULTATION: slot.start,
        S.DONE: slot.end,
        S.NO_SHOW: slot.end,
    }
    by_doctor = {S.IN_CONSULTATION, S.DONE}
    return [Step(s, times[s], s in by_doctor) for s in path_to(slot, status)]


def _fields(slot: PlannedSlot, status: str, steps: list[Step]) -> dict[str, Any]:
    at = {step.to_status: step.at for step in steps}
    return {
        "status": status,
        "cancel_reason": slot.cancel_reason if status == S.CANCELLED else "",
        "arrived_at": at.get(S.ARRIVED),
        "called_at": at.get(S.IN_CONSULTATION),
    }


def plan(reference: date) -> list[PlannedSlot]:
    from common.seed import _holidays

    holidays: set[date] = set()
    for first_day, last_day, _reason in _holidays():
        day = first_day
        while day <= last_day:
            holidays.add(day)
            day += timedelta(days=1)
    slots: list[PlannedSlot] = []
    for offset in range(-HISTORY_DAYS, FUTURE_DAYS + 1):
        day = reference + timedelta(days=offset)
        for doctor_index in range(len(DOCTOR_KEYS)):
            slots.extend(plan_day(day, doctor_index, holidays))
    return slots


def _history(
    appointment: Appointment, steps: Iterable[Step], previous: str, users: dict[str, User]
) -> list[AppointmentStatusHistory]:
    rows = []
    for step in steps:
        author = appointment.doctor if step.by_doctor else users[SECRETARY_KEY]
        rows.append(
            AppointmentStatusHistory(
                appointment=appointment,
                from_status=previous,
                to_status=step.to_status,
                changed_by=author,
                changed_at=step.at,
            )
        )
        previous = step.to_status
    return rows


def seed_appointments(users: dict[str, User], reference: date, report: Any) -> None:
    from common.seed import stable_id

    slots = plan(reference)
    patients = {
        number: patient
        for number, patient in (
            (int(p.file_number.rsplit("-", 1)[1]), p)
            for p in Patient.objects.filter(file_number__startswith="P-2025-")
        )
    }
    types = {t.label: t for t in AppointmentType.objects.filter(label__in=DURATIONS)}
    existing = {
        a.pk: a
        for a in Appointment.objects.filter(pk__in=[stable_id("appointment", s.key) for s in slots])
    }
    history: dict[Any, list[str]] = {}
    for appointment_id, to_status in AppointmentStatusHistory.objects.filter(
        appointment_id__in=existing
    ).values_list("appointment_id", "to_status"):
        history.setdefault(appointment_id, []).append(to_status)
    secretary = users[SECRETARY_KEY]
    missing: list[tuple[Appointment, list[Step]]] = []
    user_changed = 0
    for slot in slots:
        pk = stable_id("appointment", slot.key)
        doctor = users[slot.doctor_key]
        patient = patients.get(slot.patient_number)
        status = status_on(slot, reference)
        steps = steps_for(slot, status, reference)
        current = existing.get(pk)
        if current is None:
            if patient is None or patient.status != PatientStatus.ACTIVE:
                continue  # a file archived or merged by a user gets no new demo appointment
            missing.append(
                (
                    Appointment(
                        id=pk,
                        patient=patient,
                        doctor=doctor,
                        type=types[slot.type_label],
                        start=slot.start,
                        end=slot.end,
                        reason=slot.reason,
                        created_by=secretary,
                        updated_by=secretary,
                        **_fields(slot, status, steps),
                    ),
                    steps,
                )
            )
            continue
        planned = (patient.pk if patient else None, doctor.pk, slot.start, slot.end)
        actual = (current.patient_id, current.doctor_id, current.start, current.end)
        done = history.get(pk, [])
        target = [step.to_status for step in steps]
        if planned != actual or done != target[: len(done)] or len(done) > len(target):
            user_changed += 1  # moved, merged or given another status: the user's choice
            continue
        if len(done) == len(target):
            report.count("rendez-vous", created=False, changed=False)
            continue
        with transaction.atomic():
            update_with_version(current, current.version, None, **_fields(slot, status, steps))
            AppointmentStatusHistory.objects.bulk_create(
                _history(current, steps[len(done) :], done[-1] if done else "", users)
            )
        report.count("rendez-vous", created=False, changed=True)
    _create(missing, users, report)
    if user_changed:
        report.skipped.append(f"{user_changed} rendez-vous modifiés par un utilisateur")


def _create(
    missing: list[tuple[Appointment, list[Step]]], users: dict[str, User], report: Any
) -> None:
    """Insert in one statement; if a user's appointment takes a demo slot (RG-08, RG-11), fall
    back to one savepoint per row and leave the colliding demo slots out."""
    try:
        with transaction.atomic():
            created = Appointment.objects.bulk_create([a for a, _ in missing])
    except IntegrityError:
        created = []
        for appointment, _steps in missing:
            try:
                with transaction.atomic():
                    appointment.save(force_insert=True)
                created.append(appointment)
            except IntegrityError:
                report.skipped.append(f"créneau de démonstration occupé : {appointment.start}")
    steps_by_id = {a.pk: steps for a, steps in missing}
    rows: list[AppointmentStatusHistory] = []
    for appointment in created:
        rows.extend(_history(appointment, steps_by_id[appointment.pk], "", users))
        report.count("rendez-vous", created=True, changed=True)
    AppointmentStatusHistory.objects.bulk_create(rows, batch_size=2000)
