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

Absences (EF-74, D-65): a slot that is not cancelled ends « Absent » with a probability
p = sigmoid(ABSENCE_BASE_LOGIT + Σ effects), drawn with its own generator so that the rest of
the agenda is unchanged. The documented factors (each a named constant below) all raise p:

- longer lead time: LEAD_TIME_EFFECT_PER_WEEK per week between booking and visit, at most
  LEAD_TIME_MAX_WEEKS weeks;
- first visit: FIRST_VISIT_EFFECT on a « Première visite » appointment (the seed does not
  follow each patient's first booking, the type stands for it);
- a per-patient propensity: some patients often miss, N(0, PATIENT_PROPENSITY_SD) per file;
- Monday: MONDAY_EFFECT; late afternoon (from LATE_AFTERNOON_FROM): LATE_AFTERNOON_EFFECT;
- younger adults (YOUNG_ADULT_AGES on the day): YOUNG_ADULT_EFFECT;
- no reminder consent: NO_REMINDER_CONSENT_EFFECT.

Sex and coverage have no effect: they are not inputs of `absence_probability`. Each slot also
has a lead time (`lead`, own generator); its booking time (`created_at` and the « Planifié »
step) is the start minus the lead time, but never later than just before the reference morning
(an appointment still to come was booked before today). Lead time and outcome depend on the
day, the doctor and the patient, never on `SEED_TODAY` (D-49); only the booking timestamp of a
slot still to come does.
"""

import math
import random
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from functools import cache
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

# --- Absence factors (EF-74, D-65): logit effects, all documented in the module docstring ----
# Base log-odds: keeps absences close to the former share, about 4 % of the finished visits
# (3.6 % of all past demo slots before T-62).
ABSENCE_BASE_LOGIT = -5.3
# Each week between booking and visit adds this much, up to LEAD_TIME_MAX_WEEKS weeks.
LEAD_TIME_EFFECT_PER_WEEK = 0.6
LEAD_TIME_MAX_WEEKS = 4
# A « Première visite » (new patient): more often missed than a follow-up.
FIRST_VISIT_TYPE = "Première visite"
FIRST_VISIT_EFFECT = 1.0
# Per-patient propensity: standard deviation of a patient's own log-odds shift.
PATIENT_PROPENSITY_SD = 0.6
# Monday appointments.
MONDAY_EFFECT = 0.7
# Late-afternoon appointments (start at or after LATE_AFTERNOON_FROM, local time).
LATE_AFTERNOON_FROM = time(16)
LATE_AFTERNOON_EFFECT = 0.8
# Younger adults, by age (years) on the day of the appointment.
YOUNG_ADULT_AGES = (18, 29)
YOUNG_ADULT_EFFECT = 0.6
# Patients who did not consent to reminders (EF-66): no e-mail the day before.
NO_REMINDER_CONSENT_EFFECT = 0.8
# Lead time buckets: (share, shortest, longest) in hours; the first one is « same or next day ».
LEAD_TIME_BUCKETS = ((0.25, 3, 24), (0.40, 2 * 24, 7 * 24), (0.35, 8 * 24, 30 * 24))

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
    lead: timedelta  # booking → start (EF-74); the booking time itself is `booked_at`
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


@dataclass(frozen=True)
class PatientProfile:
    """What the absence model knows of a demo patient: never sex nor coverage (D-65)."""

    birth_date: date
    reminder_consent: bool
    propensity: float


@cache
def patient_profiles() -> dict[int, PatientProfile]:
    from common.seed import patient_rows  # common.seed imports this module

    return {
        row["number"]: PatientProfile(
            birth_date=row["birth_date"],
            reminder_consent=row["reminder_consent"],
            propensity=random.Random(f"propensity:{row['number']}").gauss(  # noqa: S311
                0, PATIENT_PROPENSITY_SD
            ),
        )
        for row in patient_rows()
    }


def lead_time(key: str) -> timedelta:
    """Booking → start of one slot; its own generator, so the agenda draws are unchanged."""
    rng = random.Random(f"lead:{key}")  # noqa: S311 - fake data
    draw, floor = rng.random(), 0.0
    _share, shortest, longest = LEAD_TIME_BUCKETS[-1]
    for share, low, high in LEAD_TIME_BUCKETS:
        floor += share
        if draw < floor:
            shortest, longest = low, high
            break
    return timedelta(hours=rng.uniform(shortest, longest))


def _age(birth_date: date, day: date) -> int:
    return day.year - birth_date.year - ((day.month, day.day) < (birth_date.month, birth_date.day))


def absence_probability(
    *, lead: timedelta, type_label: str, start: datetime, profile: PatientProfile
) -> float:
    """p(Absent) of a slot that is not cancelled (EF-74 seed factors, module docstring)."""
    local = timezone.localtime(start)
    weeks = min(lead.total_seconds() / (7 * 86400), LEAD_TIME_MAX_WEEKS)
    youngest, oldest = YOUNG_ADULT_AGES
    logit = ABSENCE_BASE_LOGIT + LEAD_TIME_EFFECT_PER_WEEK * weeks + profile.propensity
    if type_label == FIRST_VISIT_TYPE:
        logit += FIRST_VISIT_EFFECT
    if local.weekday() == 0:
        logit += MONDAY_EFFECT
    if local.time() >= LATE_AFTERNOON_FROM:
        logit += LATE_AFTERNOON_EFFECT
    if youngest <= _age(profile.birth_date, local.date()) <= oldest:
        logit += YOUNG_ADULT_EFFECT
    if not profile.reminder_consent:
        logit += NO_REMINDER_CONSENT_EFFECT
    return 1 / (1 + math.exp(-logit))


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
    # Lead time and absence: own generators per slot, so the draws above stay as they were.
    profiles = patient_profiles()
    for index, draft in enumerate(drafts):
        key = f"{day.isoformat()}:{doctor_key}:{index}"
        draft["lead"] = lead_time(key)
        if draft["outcome"] == S.CANCELLED:
            continue
        p = absence_probability(
            lead=draft["lead"],
            type_label=draft["type_label"],
            start=draft["start"],
            profile=profiles[draft["patient_number"]],
        )
        absent = random.Random(f"absence:{key}").random() < p  # noqa: S311 - fake data
        draft["outcome"] = S.NO_SHOW if absent else S.DONE
    # The waiting-room mix of the reference day, by order of the day's visits. Only patients
    # who come are seen: an absent one stays « Confirmé » on the day (not there yet), so the
    # outcome of every slot, early or late in the day, is the one drawn above.
    kept = [d for d in drafts if d["outcome"] != S.CANCELLED]
    seen = round(len(kept) * data.TODAY_DONE_SHARE)
    position = 0
    for draft in kept:
        draft["today_status"] = S.CONFIRMED
        if draft["outcome"] == S.NO_SHOW:
            continue
        if position < seen:
            draft["today_status"] = S.DONE
        elif position == seen:
            draft["today_status"] = S.IN_CONSULTATION
        elif position <= seen + data.TODAY_ARRIVED:
            draft["today_status"] = S.ARRIVED
        position += 1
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


def booked_at(slot: PlannedSlot, reference: date) -> datetime:
    """Start minus the lead time, but never after the reference day starts: an appointment
    still to come had been booked by then (the only SEED_TODAY-dependent time, D-49)."""
    # In UTC: on a local datetime, Python subtracts wall-clock time (an hour off across a
    # change of offset); the booking is exactly `lead` before the start.
    return min(
        slot.start.astimezone(UTC) - slot.lead, _aware(reference, time.min) - timedelta(hours=2)
    )


def steps_for(slot: PlannedSlot, status: str, reference: date) -> list[Step]:
    """Each transition with its time: booking and confirmation never after the reference day
    starts (they had happened by then), each after the one before, the rest at the visit's own
    time."""
    morning = _aware(reference, time.min)
    booked = booked_at(slot, reference)
    confirmed = min(
        max(slot.start - timedelta(days=1), booked + timedelta(minutes=30)),
        morning - timedelta(hours=1),
    )
    decided = confirmed if slot.confirmed else booked
    times: dict[str, datetime] = {
        S.SCHEDULED: booked,
        S.CONFIRMED: confirmed,
        S.CANCELLED: max(slot.start - timedelta(hours=12), decided + timedelta(minutes=15)),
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
    # Booking time = the « Planifié » step (EF-74 lead time); `auto_now_add` set it to now.
    for appointment in created:
        appointment.created_at = steps_by_id[appointment.pk][0].at
    Appointment.objects.bulk_update(created, ["created_at"], batch_size=2000)
    rows: list[AppointmentStatusHistory] = []
    for appointment in created:
        rows.extend(_history(appointment, steps_by_id[appointment.pk], "", users))
        report.count("rendez-vous", created=True, changed=True)
    AppointmentStatusHistory.objects.bulk_create(rows, batch_size=2000)
