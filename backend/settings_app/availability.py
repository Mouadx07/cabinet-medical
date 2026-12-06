"""RG-09: an appointment is inside the opening hours, outside the break, outside public
holidays and clinic closures, and outside the leave of its doctor.

`unavailability_reason` is the single check used by scheduling (T-26). Datetimes are
compared in Africa/Casablanca (the clinic's time zone), whatever zone they come in.
"""

from dataclasses import dataclass
from datetime import date, datetime, time
from enum import StrEnum
from typing import Any

from django.db.models import Q
from django.utils import timezone

from settings_app.models import Closure, OpeningHours


class Unavailable(StrEnum):
    OUTSIDE_OPENING_HOURS = "outside_opening_hours"
    DURING_BREAK = "during_break"
    CLINIC_CLOSED = "clinic_closed"
    DOCTOR_ON_LEAVE = "doctor_on_leave"


MESSAGES = {
    Unavailable.OUTSIDE_OPENING_HOURS: "Ce créneau est en dehors des horaires d’ouverture.",
    Unavailable.DURING_BREAK: "Ce créneau tombe pendant la pause du cabinet.",
    Unavailable.CLINIC_CLOSED: "Le cabinet est fermé ce jour-là (jour férié ou fermeture).",
    Unavailable.DOCTOR_ON_LEAVE: "Le médecin est absent ce jour-là (congé).",
}


@dataclass(frozen=True)
class Rules:
    """What decides whether a day is open: the closures and the opening hours, loaded once
    for a range of days (EF-25: one query each, not one per day)."""

    closures: tuple[Closure, ...]
    hours: dict[int, OpeningHours]  # by weekday, open days only

    @classmethod
    def load(cls, doctor_id: Any, first: date, last: date) -> "Rules":
        closures = Closure.objects.filter(is_active=True, start_date__lte=last, end_date__gte=first)
        who = Q(doctor__isnull=True)
        if doctor_id is not None:
            who |= Q(doctor_id=doctor_id)
        hours = {h.weekday: h for h in OpeningHours.objects.filter(is_open=True)}
        return cls(tuple(closures.filter(who)), hours)

    def closed_reason(self, doctor_id: Any, day: date) -> Unavailable | None:
        covering = [c for c in self.closures if c.start_date <= day <= c.end_date]
        if any(c.doctor_id is None for c in covering):
            return Unavailable.CLINIC_CLOSED
        if doctor_id is not None and any(str(c.doctor_id) == str(doctor_id) for c in covering):
            return Unavailable.DOCTOR_ON_LEAVE
        hours = self.hours.get(day.weekday())
        if hours is None or hours.start is None or hours.end is None:
            return Unavailable.OUTSIDE_OPENING_HOURS
        return None

    def open_intervals(
        self, doctor_id: Any, day: date
    ) -> tuple[list[tuple[datetime, datetime]], str | None]:
        reason = self.closed_reason(doctor_id, day)
        if reason is not None:
            return [], reason
        hours = self.hours[day.weekday()]
        if hours.start is None or hours.end is None:  # already refused by closed_reason
            return [], Unavailable.OUTSIDE_OPENING_HOURS
        zone = timezone.get_current_timezone()

        def at(moment: time) -> datetime:
            return timezone.make_aware(datetime.combine(day, moment), zone)

        if (
            hours.break_start is not None
            and hours.break_end is not None
            and hours.start < hours.break_start < hours.break_end < hours.end
        ):
            return [
                (at(hours.start), at(hours.break_start)),
                (at(hours.break_end), at(hours.end)),
            ], None
        return [(at(hours.start), at(hours.end))], None


def closed_reason(doctor_id: Any, day: date) -> Unavailable | None:
    """Why the whole `day` cannot be booked for `doctor_id` (holiday, closure, leave, closed
    weekday), or None when it has opening hours."""
    return Rules.load(doctor_id, day, day).closed_reason(doctor_id, day)


def open_intervals(doctor_id: Any, day: date) -> tuple[list[tuple[datetime, datetime]], str | None]:
    """The bookable intervals of `day` (opening hours minus the break, aware datetimes in
    Africa/Casablanca) and, when there are none, the reason. Same rules as
    `unavailability_reason`: a slot is bookable iff it fits in one of these intervals."""
    return Rules.load(doctor_id, day, day).open_intervals(doctor_id, day)


def unavailability_reason(doctor_id: Any, start: datetime, end: datetime) -> Unavailable | None:
    """Why `[start, end)` cannot be booked for `doctor_id`, or None when it can."""
    local_start = timezone.localtime(start)
    local_end = timezone.localtime(end)
    day = local_start.date()
    # It must fit in one day's opening hours (a day closes before midnight).
    if local_end <= local_start or local_end.date() != day:
        return Unavailable.OUTSIDE_OPENING_HOURS

    reason = closed_reason(doctor_id, day)
    if reason is not None:
        return reason
    hours = OpeningHours.objects.get(weekday=day.weekday())
    if hours.start is None or hours.end is None:  # already refused by closed_reason
        return Unavailable.OUTSIDE_OPENING_HOURS
    start_time, end_time = local_start.time(), local_end.time()
    if start_time < hours.start or end_time > hours.end:
        return Unavailable.OUTSIDE_OPENING_HOURS
    if (
        hours.break_start is not None
        and hours.break_end is not None
        and start_time < hours.break_end
        and end_time > hours.break_start
    ):
        return Unavailable.DURING_BREAK
    return None
