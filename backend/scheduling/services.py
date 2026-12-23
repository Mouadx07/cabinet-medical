"""Scheduling rules (EF-26 → EF-32, RG-08 → RG-13, cahier §6.7, D-47, D-49).

Views stay thin and call these functions. Access is declared by the views with the matrix
actions `agenda.view`, `appointments.manage` (doctor: own agenda only, D-08) and
`waiting_room.manage` (§3.2); creation and a move to another doctor call `require_own` here.

The overlap rules (RG-08, RG-11) are enforced by the database exclusion constraints, so they
hold even for simultaneous bookings (CA-03): the services only translate the refusal into a
409 with the next free slots (EF-27). Opening hours, the 5-minute grid and the past
(RG-09, RG-10) are checked here, before the write, with the same 409 answer.
"""

import logging
import smtplib
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Any

from django.conf import settings
from django.core.mail import send_mail
from django.db import IntegrityError, OperationalError, transaction
from django.db.models import F, OuterRef, Prefetch, Q, QuerySet, Subquery
from django.utils import timezone
from rest_framework import serializers

from accounts.models import Role, User
from audit import services as audit
from audit.models import AuditAction, AuditResult
from common.errors import BusinessRuleError, ConflictError
from common.locking import StaleVersionError, update_with_version
from common.permissions_matrix import require_own
from patients.models import Patient, PatientStatus
from scheduling.models import (
    DOCTOR_OVERLAP,
    FINAL_STATUSES,
    PATIENT_OVERLAP,
    Appointment,
    AppointmentStatus,
    AppointmentStatusHistory,
)
from settings_app.availability import MESSAGES as UNAVAILABLE_MESSAGES
from settings_app.availability import open_intervals, unavailability_reason
from settings_app.models import MAX_DURATION, MIN_DURATION, AppointmentType
from settings_app.services import get_clinic

S = AppointmentStatus
MANAGE = "appointments.manage"

GRID_MINUTES = 5  # RG-10
SUGGESTION_COUNT = 3  # EF-27
SUGGESTION_HORIZON_DAYS = 30  # D-49
BOOKING_HORIZON_DAYS = 365  # D-57: the last bookable local day is today + 365
CALENDAR_MAX_DAYS = 42  # D-48
CALENDAR_MAX_ROWS = 2000  # D-48
DEADLOCK_RETRIES = 3  # CA-03: a booking that loses a deadlock is written again (409 then)

# Cahier §6.7, exactly. Planifié → Arrivé goes through Confirmé (two recorded transitions).
TRANSITIONS: dict[str, frozenset[str]] = {
    S.SCHEDULED: frozenset({S.CONFIRMED, S.CANCELLED, S.NO_SHOW}),
    S.CONFIRMED: frozenset({S.ARRIVED, S.CANCELLED, S.NO_SHOW}),
    S.ARRIVED: frozenset({S.IN_CONSULTATION}),
    S.IN_CONSULTATION: frozenset({S.DONE}),
}
# Statuses that still hold an upcoming visit (patient file « Prochain rendez-vous », D-46).
UPCOMING_STATUSES = (S.SCHEDULED, S.CONFIRMED)

OVERLAP_MESSAGES = {
    DOCTOR_OVERLAP: "Ce créneau chevauche un autre rendez-vous du médecin.",
    PATIENT_OVERLAP: "Le patient a déjà un rendez-vous sur ce créneau.",
}
PAST = "Impossible de placer un rendez-vous dans le passé."
TOO_FAR = "Impossible de placer un rendez-vous plus d’un an à l’avance."
OFF_GRID = "L’heure de début doit tomber sur un pas de 5 minutes."
BAD_DURATION = "La durée doit être comprise entre 5 et 120 minutes, par pas de 5 minutes."
BAD_DOCTOR = "Choisissez un médecin actif."
PATIENT_NOT_ACTIVE = (
    "Ce patient est archivé ou fusionné : réactivez la fiche ou choisissez-en une autre."
)
TYPE_INACTIVE = "Ce type de rendez-vous n’est plus proposé."
LOCKED = "Ce rendez-vous est {status} : il ne peut plus être modifié ni déplacé."
INVALID_TRANSITION = "Impossible de passer un rendez-vous « {current} » à « {target} »."
NO_SHOW_TOO_EARLY = (
    "Un patient ne peut être marqué absent qu’après l’heure de début du rendez-vous."
)
CANCEL_REASON_REQUIRED = "Indiquez le motif de l’annulation."


# --- Time helpers --------------------------------------------------------------------------


def ceil_to_grid(moment: datetime) -> datetime:
    """The first instant on the 5-minute grid (local time) at or after `moment`."""
    local = timezone.localtime(moment)
    floored = local.replace(second=0, microsecond=0) - timedelta(
        minutes=local.minute % GRID_MINUTES
    )
    return floored if floored == local else floored + timedelta(minutes=GRID_MINUTES)


def day_bounds(day: date) -> tuple[datetime, datetime]:
    """[00:00, next day 00:00[ of a local day, as aware datetimes.

    The last representable day (31/12/9999) has no next day: its end is the latest datetime
    (T-50 A-02, it used to overflow into a 500)."""
    zone = timezone.get_current_timezone()
    start = timezone.make_aware(datetime.combine(day, time.min), zone)
    if day == date.max:
        return start, timezone.make_aware(datetime.max, zone)
    end = timezone.make_aware(datetime.combine(day + timedelta(days=1), time.min), zone)
    return start, end


def _iso(moment: datetime) -> Any:
    return serializers.DateTimeField().to_representation(moment)


# --- Suggestions (EF-27) -------------------------------------------------------------------


def free_slots(
    *,
    doctor_id: Any,
    patient_id: Any,
    duration: int,
    after: datetime,
    exclude_id: Any = None,
    count: int = SUGGESTION_COUNT,
) -> list[tuple[datetime, datetime]]:
    """The next `count` free slots of `duration` minutes from `after` (D-49): on the 5-minute
    grid, not in the past, inside the opening hours of a day the doctor works (RG-09), free
    for the doctor and for the patient (RG-08, RG-11), not overlapping each other, at most
    30 days ahead. `exclude_id` (the appointment being moved) is not counted as busy."""
    length = timedelta(minutes=duration)
    begin = ceil_to_grid(max(after, timezone.now()))
    first_day = timezone.localtime(begin).date()
    slots: list[tuple[datetime, datetime]] = []
    for offset in range(SUGGESTION_HORIZON_DAYS + 1):
        intervals, _reason = open_intervals(doctor_id, first_day + timedelta(days=offset))
        if not intervals:
            continue
        busy_qs = Appointment.objects.filter(
            Q(doctor_id=doctor_id) | Q(patient_id=patient_id),
            start__lt=intervals[-1][1],
            end__gt=intervals[0][0],
        ).exclude(status=S.CANCELLED)
        if exclude_id is not None:
            busy_qs = busy_qs.exclude(pk=exclude_id)
        busy = list(busy_qs.values_list("start", "end"))
        for open_start, open_end in intervals:
            candidate = ceil_to_grid(max(open_start, begin))
            while candidate + length <= open_end:
                end = candidate + length
                clashes = [b_end for b_start, b_end in busy if b_start < end and b_end > candidate]
                if clashes:
                    candidate = ceil_to_grid(max(clashes))
                    continue
                slots.append((candidate, end))
                if len(slots) == count:
                    return slots
                candidate = end
    return slots


def _slot_refused(
    code: str,
    message: str,
    *,
    doctor_id: Any,
    patient_id: Any,
    start: datetime,
    duration: int,
    exclude_id: Any,
) -> ConflictError:
    """EF-27: HTTP 409 and the next 3 free slots."""
    suggestions = free_slots(
        doctor_id=doctor_id,
        patient_id=patient_id,
        duration=duration,
        after=start,
        exclude_id=exclude_id,
    )
    return ConflictError(
        code,
        message,
        fields={"start": [message]},
        extra={"suggestions": [{"start": _iso(s), "end": _iso(e)} for s, e in suggestions]},
    )


# --- Checks --------------------------------------------------------------------------------


def _check_doctor(doctor: User) -> None:
    if not doctor.has_role(Role.MEDECIN) or not doctor.is_active:
        raise BusinessRuleError("invalid_doctor", BAD_DOCTOR, fields={"doctor": [BAD_DOCTOR]})


def _check_patient(patient: Patient) -> None:
    if patient.status != PatientStatus.ACTIVE:
        raise BusinessRuleError(
            "patient_not_active", PATIENT_NOT_ACTIVE, fields={"patient": [PATIENT_NOT_ACTIVE]}
        )


def _check_type(appointment_type: AppointmentType) -> None:
    if not appointment_type.is_active:
        raise BusinessRuleError(
            "appointment_type_inactive", TYPE_INACTIVE, fields={"type": [TYPE_INACTIVE]}
        )


def _check_duration(duration: int) -> None:
    if not MIN_DURATION <= duration <= MAX_DURATION or duration % GRID_MINUTES:
        raise BusinessRuleError(
            "invalid_duration", BAD_DURATION, fields={"duration": [BAD_DURATION]}
        )


def _check_slot(
    *, doctor_id: Any, patient_id: Any, start: datetime, duration: int, exclude_id: Any
) -> None:
    """RG-10 (past, 5-minute grid) and RG-09 (hours, break, holidays, leave): 409 + slots.
    D-57 (more than a year ahead): 400."""
    refuse: Callable[[str, str], ConflictError] = lambda code, message: _slot_refused(  # noqa: E731
        code,
        message,
        doctor_id=doctor_id,
        patient_id=patient_id,
        start=start,
        duration=duration,
        exclude_id=exclude_id,
    )
    if start < timezone.now():
        raise refuse("slot_in_past", PAST)
    local = timezone.localtime(start)
    if local.date() > timezone.localdate() + timedelta(days=BOOKING_HORIZON_DAYS):
        # D-57: a plain 400 (no suggestions): the user mistyped the date, nothing is in the way.
        raise BusinessRuleError("slot_too_far", TOO_FAR, fields={"start": [TOO_FAR]})
    if local.minute % GRID_MINUTES or local.second or local.microsecond:
        raise refuse("slot_off_grid", OFF_GRID)
    reason = unavailability_reason(doctor_id, start, start + timedelta(minutes=duration))
    if reason is not None:
        raise refuse(reason.value, UNAVAILABLE_MESSAGES[reason])


def _is_deadlock(exc: OperationalError) -> bool:
    """PostgreSQL `deadlock_detected` (SQLSTATE 40P01), from the driver error."""
    return getattr(exc.__cause__, "sqlstate", None) == "40P01"


def _constraint_name(exc: IntegrityError) -> str | None:
    diag = getattr(exc.__cause__, "diag", None)
    return getattr(diag, "constraint_name", None)


def _write_or_conflict[T](
    write: Callable[[], T],
    *,
    doctor_id: Any,
    patient_id: Any,
    start: datetime,
    duration: int,
    exclude_id: Any,
) -> T:
    """Run `write` in a savepoint; an overlap refused by the database (RG-08, RG-11) becomes
    a 409 with the next free slots (EF-27).

    CA-03: bookings racing for one slot may deadlock while PostgreSQL checks the exclusion
    constraints (each waits for the other's uncommitted row). The victim's savepoint is rolled
    back and the write runs again: it then meets the committed winner, hence the 409, never a
    500. Other database errors are not retried.
    """
    for attempt in range(DEADLOCK_RETRIES + 1):
        try:
            with transaction.atomic():
                return write()
        except OperationalError as exc:
            if not _is_deadlock(exc) or attempt == DEADLOCK_RETRIES:
                raise
        except IntegrityError as exc:
            constraint = _constraint_name(exc)
            if constraint not in OVERLAP_MESSAGES:
                raise
            raise _slot_refused(
                "slot_conflict",
                OVERLAP_MESSAGES[constraint],
                doctor_id=doctor_id,
                patient_id=patient_id,
                start=start,
                duration=duration,
                exclude_id=exclude_id,
            ) from exc
    raise AssertionError("unreachable: the last attempt returns or raises")


def _record(
    appointment: Appointment, from_status: str, to_status: str, actor: Any, at: datetime
) -> None:
    AppointmentStatusHistory.objects.create(
        appointment=appointment,
        from_status=from_status,
        to_status=to_status,
        changed_by=actor if getattr(actor, "is_authenticated", False) else None,
        changed_at=at,
    )


# --- Create, move, edit (EF-26 → EF-28) ----------------------------------------------------


def create_appointment(
    actor: Any,
    *,
    patient: Patient,
    doctor: User,
    type: AppointmentType,
    start: datetime,
    duration: int | None = None,
    reason: str = "",
) -> Appointment:
    """EF-26: book a slot, status Planifié. The duration defaults to the type's (EF-61)."""
    require_own(actor, MANAGE, doctor.id)
    _check_doctor(doctor)
    _check_patient(patient)
    _check_type(type)
    duration = duration if duration is not None else type.default_duration
    _check_duration(duration)
    slot: dict[str, Any] = {
        "doctor_id": doctor.id,
        "patient_id": patient.id,
        "start": start,
        "duration": duration,
        "exclude_id": None,
    }
    _check_slot(**slot)
    author = actor if getattr(actor, "is_authenticated", False) else None

    def write() -> Appointment:
        appointment = Appointment.objects.create(
            patient=patient,
            doctor=doctor,
            type=type,
            start=start,
            end=start + timedelta(minutes=duration),
            reason=reason,
            created_by=author,
            updated_by=author,
        )
        _record(appointment, "", S.SCHEDULED, actor, appointment.created_at)
        return appointment

    return _write_or_conflict(write, **slot)


def update_appointment(
    actor: Any, appointment: Appointment, version: int, **changes: Any
) -> Appointment:
    """EF-28: move, resize, change doctor, type or reason, with the creation checks.

    The patient never changes. RG-13: a Terminé, Annulé or Absent appointment is frozen. RG-10
    and RG-09 apply when the time or the doctor changes; the appointment itself is not counted
    as busy (D-49)."""
    with transaction.atomic():
        current = Appointment.objects.select_for_update().get(pk=appointment.pk)
        if current.version != version:
            raise StaleVersionError(current)
        if current.status in FINAL_STATUSES:
            raise ConflictError(
                "appointment_locked",
                LOCKED.format(status=current.get_status_display().lower()),
            )
        doctor: User = changes.get("doctor", current.doctor)
        start: datetime = changes.get("start", current.start)
        duration: int = changes.get("duration", current.duration)
        values: dict[str, Any] = {}
        if doctor.id != current.doctor_id:
            require_own(actor, MANAGE, doctor.id)
            _check_doctor(doctor)
            values["doctor"] = doctor
        if "type" in changes and changes["type"].id != current.type_id:
            _check_type(changes["type"])
            values["type"] = changes["type"]
        if "reason" in changes and changes["reason"] != current.reason:
            values["reason"] = changes["reason"]
        _check_duration(duration)
        end = start + timedelta(minutes=duration)
        if start != current.start or end != current.end:
            values["start"], values["end"] = start, end
        slot: dict[str, Any] = {
            "doctor_id": doctor.id,
            "patient_id": current.patient_id,
            "start": start,
            "duration": duration,
            "exclude_id": current.pk,
        }
        if "start" in values or "doctor" in values:
            _check_slot(**slot)
        if not values:
            return current
        return _write_or_conflict(
            lambda: update_with_version(current, version, actor, **values), **slot
        )


# --- Status changes (EF-29 → EF-32, RG-12, RG-13) ------------------------------------------


def transition_path(current: str, target: str) -> list[str]:
    """The statuses an appointment goes through from `current` to `target` (§6.7), or 409."""
    if target in TRANSITIONS.get(current, frozenset()):
        return [target]
    if current == S.SCHEDULED and target == S.ARRIVED:
        return [S.CONFIRMED, S.ARRIVED]  # « Arrivé » confirms automatically (§6.7)
    raise ConflictError(
        "invalid_transition",
        INVALID_TRANSITION.format(current=S(current).label, target=S(target).label),
    )


def change_status(
    actor: Any, appointment: Appointment, version: int, target: str, *, reason: str = ""
) -> Appointment:
    """Apply one §6.7 transition and record every step with its author and time (EF-30)."""
    with transaction.atomic():
        current = Appointment.objects.select_for_update().get(pk=appointment.pk)
        if current.version != version:
            raise StaleVersionError(current)
        path = transition_path(current.status, target)
        now = timezone.now()
        values: dict[str, Any] = {"status": target}
        if target == S.NO_SHOW and now < current.start:
            raise ConflictError("no_show_before_start", NO_SHOW_TOO_EARLY)
        if target == S.CANCELLED:
            reason = reason.strip()
            if not reason:
                raise BusinessRuleError(
                    "cancel_reason_required",
                    CANCEL_REASON_REQUIRED,
                    fields={"reason": [CANCEL_REASON_REQUIRED]},
                )
            values["cancel_reason"] = reason
        if S.ARRIVED in path:
            values["arrived_at"] = now
        if target == S.IN_CONSULTATION:
            values["called_at"] = now
        previous = current.status
        updated = update_with_version(current, version, actor, **values)
        for step in path:
            _record(updated, previous, step, actor, now)
            previous = step
    return updated


def confirm(actor: Any, appointment: Appointment, version: int) -> Appointment:
    return change_status(actor, appointment, version, S.CONFIRMED)


def cancel(actor: Any, appointment: Appointment, version: int, reason: str) -> Appointment:
    """EF-29: reason required; the slot is free at once (the constraints ignore Annulé)."""
    return change_status(actor, appointment, version, S.CANCELLED, reason=reason)


def arrive(actor: Any, appointment: Appointment, version: int) -> Appointment:
    return change_status(actor, appointment, version, S.ARRIVED)


def call(actor: Any, appointment: Appointment, version: int) -> Appointment:
    """EF-31: « Appeler » → En consultation (the consultation itself is opened by T-30)."""
    return change_status(actor, appointment, version, S.IN_CONSULTATION)


def complete(actor: Any, appointment: Appointment, version: int) -> Appointment:
    """En consultation → Terminé: the only way to « Terminé » (D-47)."""
    return change_status(actor, appointment, version, S.DONE)


def mark_no_show(actor: Any, appointment: Appointment, version: int) -> Appointment:
    return change_status(actor, appointment, version, S.NO_SHOW)


# --- Day closing (EF-32, D-47) -------------------------------------------------------------


def day_closing_list(day: date, doctor_id: Any = None) -> QuerySet[Appointment]:
    """Appointments of `day` still « Confirmé »: to be marked « Absent » (D-47)."""
    start, end = day_bounds(day)
    queryset = Appointment.objects.filter(
        status=S.CONFIRMED, start__gte=start, start__lt=end
    ).select_related("patient", "doctor", "type")
    if doctor_id is not None:
        queryset = queryset.filter(doctor_id=doctor_id)
    return queryset


def close_day(actor: Any, items: Iterable[tuple[Appointment, int]]) -> list[Appointment]:
    """Mark each (appointment, version) « Absent », all or nothing."""
    with transaction.atomic():
        return [mark_no_show(actor, appointment, version) for appointment, version in items]


# --- Reading -------------------------------------------------------------------------------


def calendar_queryset(first_day: date, last_day: date, doctor_id: Any = None) -> QuerySet[Any]:
    """Appointments starting between two local days, both included (D-48)."""
    start, _ = day_bounds(first_day)
    _, end = day_bounds(last_day)
    queryset = Appointment.objects.filter(start__gte=start, start__lt=end)
    if doctor_id is not None:
        queryset = queryset.filter(doctor_id=doctor_id)
    return queryset


def with_billing(queryset: QuerySet[Any]) -> QuerySet[Any]:
    """Annotates each appointment with its consultation id and the summary of the latest
    live invoice of that consultation (neither cancelled nor archived, D-54): the « Facturé »
    / « À facturer » chips of the waiting room (EF-31, mockup SalleAttente). Subqueries: one
    SQL query for the whole board."""
    # Imported here: billing and consultations import scheduling (no import cycle).
    from billing.models import Invoice, InvoiceStatus
    from consultations.models import Consultation

    latest = (
        Invoice.objects.filter(consultation__appointment=OuterRef("pk"), is_archived=False)
        .exclude(status=InvoiceStatus.CANCELLED)
        .order_by("-created_at")
    )
    return queryset.annotate(
        billing_consultation_id=Subquery(
            Consultation.objects.filter(appointment=OuterRef("pk")).values("pk")[:1]
        ),
        billing_invoice_id=Subquery(latest.values("pk")[:1]),
        billing_invoice_number=Subquery(latest.values("number")[:1]),
        billing_invoice_status=Subquery(latest.values("status")[:1]),
    )


# The columns a calendar row shows (`CalendarAppointmentSerializer`): the rest of the
# appointment, of its doctor and of its type is not read (T-58, ENF-11).
CALENDAR_COLUMNS = (
    "id",
    "patient_id",
    "doctor_id",
    "type_id",
    "start",
    "end",
    "reason",
    "status",
    "cancel_reason",
    "arrived_at",
    "called_at",
    "created_at",
    "updated_at",
    "version",
    "doctor__first_name",
    "doctor__last_name",
    "doctor__email",
    "type__label",
    "type__color",
)


def calendar_rows(queryset: QuerySet[Any], limit: int) -> list[Appointment]:
    """The calendar's appointments (at most `limit`) by start then doctor, with their
    billing summary (`with_billing`), doctor and type, in two queries. The patients are read
    by primary key in the second one: joined, the planner hash-joins the whole patients
    table for a week of appointments (T-58, ENF-11)."""
    patients = Patient.objects.only("id", "file_number", "first_name", "last_name")
    return list(
        with_billing(queryset)
        .select_related("doctor", "type")
        .only(*CALENDAR_COLUMNS)
        .prefetch_related(Prefetch("patient", queryset=patients))
        .order_by("start", "doctor_id")[:limit]
    )


def busy_intervals(doctor_id: Any, start: datetime, end: datetime) -> list[tuple[Any, Any]]:
    """Non-cancelled appointments of a doctor overlapping [start, end[ (EF-25)."""
    return list(
        Appointment.objects.filter(doctor_id=doctor_id, start__lt=end, end__gt=start)
        .exclude(status=S.CANCELLED)
        .order_by("start")
        .values_list("start", "end")
    )


# --- E-mail reminders (EF-66, T-56) --------------------------------------------------------

logger = logging.getLogger("medicab.reminders")


@dataclass(frozen=True)
class ReminderRun:
    sent: int
    failed: int


def reminder_candidates(day: date) -> QuerySet[Appointment]:
    """Appointments of local `day` whose patient accepted reminders and has an e-mail (EF-66).

    Cancelled, absent and other closed visits are skipped (only Planifié / Confirmé), as are
    archived or merged patients and appointments already reminded for their current start.
    """
    start, end = day_bounds(day)
    return (
        Appointment.objects.filter(
            start__gte=start,
            start__lt=end,
            status__in=UPCOMING_STATUSES,
            patient__status=PatientStatus.ACTIVE,
            patient__reminder_consent=True,
        )
        .exclude(patient__email="")
        .exclude(reminder_sent_for=F("start"))
        .select_related("patient", "doctor")
        .order_by("start")
    )


def _reminder_message(appointment: Appointment, clinic: Any) -> tuple[str, str]:
    """Subject and plain-text body, in French. Never the reason of the visit (clinical)."""
    local = timezone.localtime(appointment.start)
    when = f"{local:%d/%m/%Y} à {local:%H:%M}"
    patient = appointment.patient
    doctor = appointment.doctor.get_full_name()
    place = ", ".join(part for part in (clinic.name, clinic.address) if part)
    warn = f" au {clinic.phone}" if clinic.phone else ""
    body = (
        f"Bonjour {patient.first_name} {patient.last_name},\n\n"
        f"Nous vous rappelons votre rendez-vous de demain, le {when}, avec le Dr {doctor}.\n"
        f"Lieu : {place}\n\n"
        f"En cas d’empêchement, merci de prévenir le cabinet{warn}.\n\n"
        "Ce message automatique vous est envoyé car vous avez accepté de recevoir les rappels "
        "de rendez-vous. Merci de ne pas y répondre.\n\n"
        f"{clinic.name}\n"
    )
    return f"Rappel : votre rendez-vous du {when}", body


def send_tomorrow_reminders(now: datetime | None = None) -> ReminderRun:
    """EF-66: e-mail every consenting patient booked for tomorrow (Africa/Casablanca).

    Run by the beat schedule at 18:00 (`scheduling.tasks`) or `manage.py send_reminders`.
    Each appointment is claimed by a conditional update before the send, so two runs at the
    same time never send twice; a failed send releases the claim (the next run retries it).
    One audit event per e-mail, success or failure, without the recipient nor clinical content.
    """
    day = timezone.localdate(now) + timedelta(days=1)
    clinic = get_clinic()
    sent = failed = 0
    for appointment in reminder_candidates(day):
        previous = appointment.reminder_sent_for
        claimed = (
            Appointment.objects.filter(
                pk=appointment.pk, start=appointment.start, status__in=UPCOMING_STATUSES
            )
            .exclude(reminder_sent_for=appointment.start)
            .update(reminder_sent_for=appointment.start)
        )
        if not claimed:  # sent meanwhile by another run, moved or cancelled
            continue
        subject, body = _reminder_message(appointment, clinic)
        details = {
            "channel": "email",
            "patient_id": str(appointment.patient_id),
            "start": appointment.start.isoformat(),
        }
        try:
            send_mail(
                subject,
                body,
                settings.DEFAULT_FROM_EMAIL,
                [appointment.patient.email],
                fail_silently=False,
            )
        except Exception as error:
            # SMTP or network failure (mail server down): `smtp_error`; anything else, such as
            # a header Django refuses: `send_error`. Either way the next run retries it.
            code = (
                "smtp_error" if isinstance(error, smtplib.SMTPException | OSError) else "send_error"
            )
            Appointment.objects.filter(
                pk=appointment.pk, reminder_sent_for=appointment.start
            ).update(reminder_sent_for=previous)
            logger.warning(
                "Reminder not sent (%s) for appointment %s", type(error).__name__, appointment.pk
            )
            audit.log(
                None,
                AuditAction.REMINDER_SEND,
                appointment,
                AuditResult.FAILURE,
                {**details, "error": code},
            )
            failed += 1
            continue
        audit.log(None, AuditAction.REMINDER_SEND, appointment, AuditResult.SUCCESS, details)
        sent += 1
    logger.info("Reminders for %s: %d sent, %d failed", day.isoformat(), sent, failed)
    return ReminderRun(sent=sent, failed=failed)
