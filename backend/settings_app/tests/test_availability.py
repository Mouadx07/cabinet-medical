"""RG-09: a slot is inside opening hours, outside the break, holidays, closures and the
doctor's leave (`settings_app.availability`, used by scheduling from T-26)."""

from datetime import UTC, date, datetime, time
from zoneinfo import ZoneInfo

import pytest

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from settings_app.availability import MESSAGES, Unavailable, unavailability_reason
from settings_app.models import ClosureKind, OpeningHours
from settings_app.tests.factories import ClosureFactory

pytestmark = pytest.mark.django_db

CASABLANCA = ZoneInfo("Africa/Casablanca")
# Wednesday 3 February 2027: no public holiday.
DAY = date(2027, 2, 3)


def at(hour: int, minute: int = 0, day: date = DAY) -> datetime:
    return datetime.combine(day, time(hour, minute), tzinfo=CASABLANCA)


@pytest.fixture
def doctor() -> User:
    return UserFactory.create(role=Role.MEDECIN)


@pytest.fixture(autouse=True)
def _wednesday_open() -> None:
    OpeningHours.objects.filter(weekday=DAY.weekday()).update(
        is_open=True, start=time(9), end=time(18), break_start=time(13), break_end=time(14)
    )


def test_rg09_slot_inside_hours_is_available(doctor: User) -> None:
    assert unavailability_reason(doctor.id, at(9), at(9, 20)) is None
    assert unavailability_reason(doctor.id, at(17, 40), at(18)) is None
    assert unavailability_reason(doctor.id, at(12, 40), at(13)) is None
    assert unavailability_reason(doctor.id, at(14), at(14, 15)) is None


@pytest.mark.parametrize(
    ("start", "end"),
    [(at(8, 45), at(9, 5)), (at(17, 50), at(18, 10)), (at(18), at(18, 20)), (at(7), at(7, 15))],
)
def test_rg09_outside_opening_hours(doctor: User, start: datetime, end: datetime) -> None:
    assert unavailability_reason(doctor.id, start, end) == Unavailable.OUTSIDE_OPENING_HOURS


@pytest.mark.parametrize(
    ("start", "end"), [(at(13), at(13, 20)), (at(12, 50), at(13, 10)), (at(13, 50), at(14, 10))]
)
def test_rg09_during_break(doctor: User, start: datetime, end: datetime) -> None:
    assert unavailability_reason(doctor.id, start, end) == Unavailable.DURING_BREAK


def test_rg09_closed_weekday(doctor: User) -> None:
    sunday = date(2027, 2, 7)
    reason = unavailability_reason(doctor.id, at(10, day=sunday), at(10, 20, day=sunday))
    assert reason == Unavailable.OUTSIDE_OPENING_HOURS


def test_rg09_public_holiday_closes_the_clinic(doctor: User) -> None:
    # Fête du Trône, Friday 30 July 2027 (preloaded), even with Friday hours set.
    holiday = date(2027, 7, 30)
    OpeningHours.objects.filter(weekday=holiday.weekday()).update(
        is_open=True, start=time(9), end=time(18)
    )
    reason = unavailability_reason(doctor.id, at(10, day=holiday), at(10, 20, day=holiday))
    assert reason == Unavailable.CLINIC_CLOSED


def test_rg09_clinic_closure_over_several_days(doctor: User) -> None:
    ClosureFactory.create(start_date=date(2027, 2, 2), end_date=date(2027, 2, 4))
    assert unavailability_reason(doctor.id, at(10), at(10, 20)) == Unavailable.CLINIC_CLOSED
    assert unavailability_reason(None, at(10), at(10, 20)) == Unavailable.CLINIC_CLOSED


def test_rg09_leave_blocks_only_that_doctor(doctor: User) -> None:
    other = UserFactory.create(role=Role.MEDECIN)
    ClosureFactory.create(kind=ClosureKind.LEAVE, doctor=doctor, start_date=DAY, end_date=DAY)
    assert unavailability_reason(doctor.id, at(10), at(10, 20)) == Unavailable.DOCTOR_ON_LEAVE
    assert unavailability_reason(other.id, at(10), at(10, 20)) is None


def test_rg09_cancelled_closure_is_ignored(doctor: User) -> None:
    ClosureFactory.create(start_date=DAY, end_date=DAY, is_active=False)
    assert unavailability_reason(doctor.id, at(10), at(10, 20)) is None


def test_rg09_converts_utc_to_casablanca(doctor: User) -> None:
    # The same instants given in other zones: compared naively they would read 04:30 (closed)
    # and 13:10 (break); converted to Africa/Casablanca they are 09:30 and 18:10.
    new_york = ZoneInfo("America/New_York")
    assert (
        unavailability_reason(doctor.id, at(9, 30).astimezone(new_york), at(9, 50).astimezone(UTC))
        is None
    )
    assert (
        unavailability_reason(
            doctor.id, at(18, 10).astimezone(new_york), at(18, 30).astimezone(new_york)
        )
        == Unavailable.OUTSIDE_OPENING_HOURS
    )
    assert (
        unavailability_reason(doctor.id, at(13, 10).astimezone(UTC), at(13, 30).astimezone(UTC))
        == Unavailable.DURING_BREAK
    )


def test_rg09_slot_spanning_midnight_or_reversed(doctor: User) -> None:
    next_day = date(2027, 2, 4)
    assert unavailability_reason(doctor.id, at(17), at(9, day=next_day)) == (
        Unavailable.OUTSIDE_OPENING_HOURS
    )
    assert unavailability_reason(doctor.id, at(10), at(9)) == Unavailable.OUTSIDE_OPENING_HOURS


def test_rg09_every_reason_has_a_french_message() -> None:
    assert set(MESSAGES) == set(Unavailable)
