"""T-26: demo agenda of `manage.py seed`, relative to SEED_TODAY (Annexe B, D-49, §6.7)."""

import inspect
from collections import Counter
from dataclasses import fields
from datetime import date, datetime, time, timedelta
from typing import Any

import pytest
from django.core.management import CommandError, call_command
from django.utils import timezone

from accounts.models import User
from common import seed_agenda
from common.seed import run_seed, stable_id
from common.seed_agenda import FUTURE_DAYS, HISTORY_DAYS, plan
from scheduling import services
from scheduling.models import (
    FINAL_STATUSES,
    Appointment,
    AppointmentStatus,
    AppointmentStatusHistory,
)
from settings_app.availability import unavailability_reason

pytestmark = pytest.mark.django_db

S = AppointmentStatus
PASSWORD = "Cabinet-Demo-Seed-2026"  # noqa: S105 - fictitious test credential
TODAY = date(2026, 12, 7)  # a Monday


@pytest.fixture(autouse=True)
def _demo_password(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DEMO_PASSWORD", PASSWORD)


def _local_day(appointment: Appointment) -> date:
    return timezone.localtime(appointment.start).date()


def _by_period(today: date) -> dict[str, list[Appointment]]:
    groups: dict[str, list[Appointment]] = {"past": [], "today": [], "future": []}
    for appointment in Appointment.objects.all():
        day = _local_day(appointment)
        key = "past" if day < today else "today" if day == today else "future"
        groups[key].append(appointment)
    return groups


def _snapshot() -> tuple[list[Any], list[Any]]:
    appointments = sorted(Appointment.objects.values(), key=lambda row: str(row["id"]))
    history = sorted(
        AppointmentStatusHistory.objects.values(
            "appointment_id", "from_status", "to_status", "changed_by_id", "changed_at"
        ),
        key=lambda row: (str(row["appointment_id"]), row["changed_at"], row["to_status"]),
    )
    return appointments, history


def _is_valid_path(steps: list[tuple[str, str]]) -> bool:
    """Starts with the booking, then only §6.7 transitions (Planifié → Arrivé goes through
    Confirmé, so it never appears as a single step)."""
    if not steps or steps[0] != ("", S.SCHEDULED):
        return False
    previous: str = S.SCHEDULED
    for from_status, to_status in steps[1:]:
        if from_status != previous or to_status not in services.TRANSITIONS.get(previous, ()):
            return False
        previous = to_status
    return True


def test_d49_agenda_has_history_today_and_bookings_around_seed_today() -> None:
    run_seed(PASSWORD, TODAY)

    groups = _by_period(TODAY)
    days = [_local_day(a) for a in Appointment.objects.all()]
    assert min(days) >= TODAY - timedelta(days=HISTORY_DAYS)
    assert max(days) <= TODAY + timedelta(days=FUTURE_DAYS)
    assert len(groups["past"]) > 500  # about 3 months of two doctors' activity
    assert {a.status for a in groups["past"]} == set(FINAL_STATUSES)
    assert {S.CONFIRMED, S.ARRIVED, S.IN_CONSULTATION, S.DONE} <= {
        a.status for a in groups["today"]
    }
    waiting_room = {S.CONFIRMED, S.ARRIVED, S.IN_CONSULTATION, S.DONE, S.CANCELLED}
    assert {a.status for a in groups["today"]} <= waiting_room
    assert {a.status for a in groups["future"]} == {S.SCHEDULED, S.CONFIRMED}
    assert all(day.weekday() != 6 for day in days)  # closed on Sundays
    assert date(2026, 11, 18) not in days  # Fête de l’Indépendance


def test_d49_each_doctor_has_at_most_one_patient_in_consultation_today() -> None:
    run_seed(PASSWORD, TODAY)

    today = _by_period(TODAY)["today"]
    in_consultation = Counter(a.doctor_id for a in today if a.status == S.IN_CONSULTATION)
    assert set(in_consultation.values()) == {1}
    arrived = [a for a in today if a.status in (S.ARRIVED, S.IN_CONSULTATION, S.DONE)]
    assert all(a.arrived_at is not None for a in arrived)


def test_rg09_rg12_seeded_agenda_follows_the_rules() -> None:
    run_seed(PASSWORD, TODAY)

    appointments = list(Appointment.objects.all())
    for appointment in appointments[::15]:
        assert (
            unavailability_reason(appointment.doctor_id, appointment.start, appointment.end) is None
        ), appointment
    history: dict[Any, list[tuple[str, str]]] = {}
    for appointment_id, from_status, to_status in AppointmentStatusHistory.objects.values_list(
        "appointment_id", "from_status", "to_status"
    ):
        history.setdefault(appointment_id, []).append((from_status, to_status))
    for appointment in appointments:
        steps = history[appointment.pk]
        assert _is_valid_path(steps), steps
        assert steps[-1][1] == appointment.status
    cancelled = [a for a in appointments if a.status == S.CANCELLED]
    assert cancelled and all(a.cancel_reason for a in cancelled)


def test_d49_same_seed_today_gives_identical_data() -> None:
    run_seed(PASSWORD, TODAY)
    first = _snapshot()

    report = run_seed(PASSWORD, TODAY)

    assert not report.changed
    assert _snapshot() == first


def test_d49_plan_depends_only_on_the_day() -> None:
    later = TODAY + timedelta(days=3)
    shared = TODAY + timedelta(days=1)

    assert [s for s in plan(TODAY) if s.day == shared] == [
        s for s in plan(later) if s.day == shared
    ]


def test_d49_later_seed_today_moves_statuses_forward() -> None:
    run_seed(PASSWORD, TODAY)
    was_today = {a.pk: a.status for a in _by_period(TODAY)["today"]}

    report = run_seed(PASSWORD, TODAY + timedelta(days=1))

    assert report.updated["rendez-vous"] > 0
    for appointment in Appointment.objects.filter(pk__in=was_today):
        assert appointment.status in FINAL_STATUSES
        if was_today[appointment.pk] in (S.ARRIVED, S.IN_CONSULTATION, S.DONE):
            assert appointment.status == S.DONE  # the visit took place
    for appointment_id in was_today:
        steps = list(
            AppointmentStatusHistory.objects.filter(appointment_id=appointment_id).values_list(
                "from_status", "to_status"
            )
        )
        assert _is_valid_path(steps), steps
    newest = TODAY + timedelta(days=1 + FUTURE_DAYS)
    assert any(_local_day(a) == newest for a in Appointment.objects.all())


def test_d49_user_changes_are_kept() -> None:
    run_seed(PASSWORD, TODAY)
    secretary = User.objects.get(email="secretariat@medicab.test")
    future = sorted(_by_period(TODAY)["future"], key=lambda a: a.start)
    cancelled = services.cancel(secretary, future[0], future[0].version, "Patient en voyage")
    moved = future[-1]
    Appointment.objects.filter(pk=moved.pk).update(reason="Changé par la secrétaire")
    moved_start = moved.start + timedelta(minutes=5)
    Appointment.objects.filter(pk=moved.pk).update(
        start=moved_start, end=moved.end + timedelta(minutes=5)
    )

    report = run_seed(PASSWORD, TODAY + timedelta(days=1))

    cancelled.refresh_from_db()
    assert cancelled.status == S.CANCELLED
    assert cancelled.cancel_reason == "Patient en voyage"
    moved.refresh_from_db()
    assert moved.start == moved_start
    assert any("modifiés par un utilisateur" in item for item in report.skipped)


def test_d49_demo_slot_taken_by_a_user_is_left_out() -> None:
    run_seed(PASSWORD, TODAY)
    next_day = TODAY + timedelta(days=FUTURE_DAYS + 1)
    slot = next(s for s in plan(TODAY + timedelta(days=1)) if s.day == next_day)
    emails = {"medecin-1": "dr.benali@medicab.test", "medecin-2": "dr.elidrissi@medicab.test"}
    doctor = User.objects.get(email=emails[slot.doctor_key])
    taken = Appointment.objects.filter(doctor=doctor).first()
    assert taken is not None
    user_booking = Appointment.objects.create(
        patient=taken.patient,
        doctor=doctor,
        type=taken.type,
        start=slot.start,
        end=slot.end,
    )

    report = run_seed(PASSWORD, TODAY + timedelta(days=1))

    overlapping = Appointment.objects.filter(doctor=doctor, start__lt=slot.end, end__gt=slot.start)
    assert overlapping.get() == user_booking
    assert any("créneau de démonstration occupé" in item for item in report.skipped)


def test_d49_seed_today_comes_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SEED_TODAY", TODAY.isoformat())

    call_command("seed", stdout=_Sink())

    assert {_local_day(a) for a in Appointment.objects.all()} >= {TODAY}
    assert max(_local_day(a) for a in Appointment.objects.all()) <= TODAY + timedelta(
        days=FUTURE_DAYS
    )


def test_d49_invalid_seed_today_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SEED_TODAY", "07/12/2026")

    with pytest.raises(CommandError, match="SEED_TODAY"):
        call_command("seed", stdout=_Sink())


class _Sink:
    def write(self, *_args: Any, **_kwargs: Any) -> None:
        pass

    def flush(self) -> None:
        pass


# --- EF-74 (T-62, D-65): absences follow documented factors ---------------------------------

FACTOR_DAYS = 364  # a year of demo agenda before the reference day: enough slots per group


def _finished(reference: date = TODAY) -> list[Any]:
    """Past demo slots that were not cancelled, with the factor values of each."""
    from common.seed_agenda import patient_profiles

    profiles = patient_profiles()
    rows = []
    holidays: set[date] = set()
    for offset in range(1, FACTOR_DAYS + 1):
        day = reference - timedelta(days=offset)
        for doctor_index in range(2):
            for slot in seed_agenda.plan_day(day, doctor_index, holidays):
                if slot.outcome != S.CANCELLED:
                    rows.append((slot, profiles[slot.patient_number]))
    return rows


def _rate(rows: list[Any]) -> float:
    assert rows
    return sum(slot.outcome == S.NO_SHOW for slot, _ in rows) / len(rows)


def _split(rows: list[Any], test: Any) -> tuple[float, float]:
    """(absence rate where the factor is present, where it is not)."""
    present = [row for row in rows if test(*row)]
    absent = [row for row in rows if not test(*row)]
    return _rate(present), _rate(absent)


def _age(slot: Any, profile: Any) -> int:
    return seed_agenda._age(profile.birth_date, slot.day)


def test_ef74_seed_two_runs_give_identical_outcomes() -> None:
    first = [(s.key, s.outcome, s.lead) for s in plan(TODAY)]

    assert [(s.key, s.outcome, s.lead) for s in plan(TODAY)] == first


def test_ef74_seed_outcome_and_lead_do_not_depend_on_seed_today() -> None:
    later = TODAY + timedelta(days=3)
    shared = {TODAY - timedelta(days=offset) for offset in range(1, 20)}

    def facts(reference: date) -> list[Any]:
        return [(s.key, s.outcome, s.lead) for s in plan(reference) if s.day in shared]

    assert facts(TODAY) == facts(later)


def test_ef74_seed_factors_move_absence_rate_in_stated_direction() -> None:
    rows = _finished()
    youngest, oldest = seed_agenda.YOUNG_ADULT_AGES
    factors = {
        "longer lead time (> 2 weeks)": lambda s, p: s.lead > timedelta(days=14),
        "first visit": lambda s, p: s.type_label == seed_agenda.FIRST_VISIT_TYPE,
        "patient propensity (top third)": lambda s, p: p.propensity > 0.26,
        "Monday": lambda s, p: s.day.weekday() == 0,
        "late afternoon": lambda s, p: (
            timezone.localtime(s.start).time() >= seed_agenda.LATE_AFTERNOON_FROM
        ),
        "younger adult": lambda s, p: youngest <= _age(s, p) <= oldest,
        "no reminder consent": lambda s, p: not p.reminder_consent,
    }
    for name, test in factors.items():
        with_factor, without = _split(rows, test)
        assert with_factor > without, (name, with_factor, without)


def test_ef74_seed_sex_and_coverage_have_no_effect() -> None:
    from common.seed import patient_rows

    # Not an input of the absence model (structure) ...
    inputs = set(inspect.signature(seed_agenda.absence_probability).parameters)
    profile_fields = {f.name for f in fields(seed_agenda.PatientProfile)}
    assert inputs == {"lead", "type_label", "start", "profile"}
    assert not {"sex", "coverage_organism"} & profile_fields
    # ... and no visible gap beyond what the other factors explain by chance.
    by_number = {row["number"]: row for row in patient_rows()}
    rows = _finished()
    expected = {
        id(slot): seed_agenda.absence_probability(
            lead=slot.lead, type_label=slot.type_label, start=slot.start, profile=profile
        )
        for slot, profile in rows
    }
    for field_name, value in (("sex", "F"), ("coverage_organism", "NONE")):
        group = [r for r in rows if by_number[r[0].patient_number][field_name] == value]
        others = [r for r in rows if by_number[r[0].patient_number][field_name] != value]
        for part in (group, others):
            observed = _rate(part)
            predicted = sum(expected[id(slot)] for slot, _ in part) / len(part)
            # Each group misses as often as its documented factors predict (no hidden effect):
            # within 3 standard errors of a binomial draw of that size.
            bound = 3 * (predicted * (1 - predicted) / len(part)) ** 0.5
            assert abs(observed - predicted) < bound, (field_name, value, observed, predicted)


def test_ef74_seed_booking_time_is_start_minus_lead_time() -> None:
    run_seed(PASSWORD, TODAY)
    slots = {stable_id("appointment", s.key): s for s in plan(TODAY)}
    morning = timezone.make_aware(datetime.combine(TODAY, time.min))

    checked = 0
    for appointment in Appointment.objects.all():
        slot = slots[appointment.pk]
        booked = AppointmentStatusHistory.objects.get(
            appointment=appointment, to_status=S.SCHEDULED
        ).changed_at
        assert appointment.created_at == booked
        if slot.day < TODAY:
            assert appointment.start - appointment.created_at == slot.lead
            checked += 1
        else:  # still to come: booked before the reference day began
            assert appointment.created_at < morning
    assert checked > 500


def test_ef74_seed_absence_rate_stays_close_to_before() -> None:
    past = [s for s in plan(TODAY) if s.day < TODAY]
    finished = [s for s in past if s.outcome != S.CANCELLED]
    rate = sum(s.outcome == S.NO_SHOW for s in finished) / len(finished)

    # Before T-62: 4.1 % of the finished demo visits (3.6 % of all past slots) were absences.
    assert 0.03 <= rate <= 0.055, rate
