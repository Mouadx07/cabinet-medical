"""Appointments and their status history (EF-25 → EF-32, RG-08 → RG-13, cahier §6.7, §11).

The database guarantees what must hold even under concurrent bookings (CA-03):
- RG-08: two non-cancelled appointments of one doctor never overlap ([start, end[);
- RG-11: two non-cancelled appointments of one patient never overlap, whatever the doctor;
- an end after the start, a duration of 5 to 120 min (RG-10) and a reason on a cancellation.

Everything else (opening hours, 5-minute grid, past, transitions) is checked by
`scheduling.services`.
"""

from datetime import timedelta

from django.conf import settings
from django.contrib.postgres.constraints import ExclusionConstraint
from django.contrib.postgres.fields import DateTimeRangeField, RangeBoundary, RangeOperators
from django.db import models
from django.db.models import F, Func, Q
from django.utils import timezone

from common.models import BaseModel
from settings_app.models import MAX_DURATION, MIN_DURATION, AppointmentType

DOCTOR_OVERLAP = "appointment_no_doctor_overlap"
PATIENT_OVERLAP = "appointment_no_patient_overlap"


class AppointmentStatus(models.TextChoices):
    """Cahier §6.7. Terminé, Annulé and Absent are final (RG-13)."""

    SCHEDULED = "scheduled", "Planifié"
    CONFIRMED = "confirmed", "Confirmé"
    ARRIVED = "arrived", "Arrivé"
    IN_CONSULTATION = "in_consultation", "En consultation"
    DONE = "done", "Terminé"
    CANCELLED = "cancelled", "Annulé"
    NO_SHOW = "no_show", "Absent"


FINAL_STATUSES = frozenset(
    {AppointmentStatus.DONE, AppointmentStatus.CANCELLED, AppointmentStatus.NO_SHOW}
)


class TsTzRange(Func):
    """`tstzrange(start, end, '[)')`: the half-open interval of an appointment."""

    function = "TSTZRANGE"
    output_field = DateTimeRangeField()


def _period() -> TsTzRange:
    return TsTzRange("start", "end", RangeBoundary())


class Appointment(BaseModel):
    patient = models.ForeignKey(
        "patients.Patient", on_delete=models.PROTECT, related_name="appointments"
    )
    doctor = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="appointments"
    )
    type = models.ForeignKey(AppointmentType, on_delete=models.PROTECT, related_name="+")
    start = models.DateTimeField("début")
    end = models.DateTimeField("fin")
    # Administrative text, never medical detail (cahier §3.3, D-11).
    reason = models.CharField("motif", max_length=255, blank=True)
    status = models.CharField(
        "statut",
        max_length=20,
        choices=AppointmentStatus.choices,
        default=AppointmentStatus.SCHEDULED,
    )
    cancel_reason = models.CharField("motif d’annulation", max_length=255, blank=True)
    arrived_at = models.DateTimeField("arrivé à", null=True, blank=True)
    called_at = models.DateTimeField("appelé à", null=True, blank=True)
    # EF-66 (T-56): the start announced by the last e-mail reminder. Written only by the
    # reminder job; a reminder is due again when the appointment moves to another time.
    reminder_sent_for = models.DateTimeField(
        "rappel envoyé pour", null=True, blank=True, editable=False
    )

    # `own` scope of "Créer, déplacer, annuler un rendez-vous" (§3.2, D-08): the doctor's agenda.
    permission_owner_field = "doctor"

    class Meta:
        ordering = ["start", "doctor_id"]
        indexes = [
            models.Index(fields=["doctor", "start"], name="appointment_doctor_start_idx"),
            models.Index(fields=["patient", "start"], name="appointment_patient_start_idx"),
            models.Index(fields=["start"], name="appointment_start_idx"),
        ]
        constraints = [
            ExclusionConstraint(
                name=DOCTOR_OVERLAP,
                expressions=[
                    ("doctor", RangeOperators.EQUAL),
                    (_period(), RangeOperators.OVERLAPS),
                ],
                condition=~Q(status=AppointmentStatus.CANCELLED),
            ),
            ExclusionConstraint(
                name=PATIENT_OVERLAP,
                expressions=[
                    ("patient", RangeOperators.EQUAL),
                    (_period(), RangeOperators.OVERLAPS),
                ],
                condition=~Q(status=AppointmentStatus.CANCELLED),
            ),
            models.CheckConstraint(
                condition=Q(end__gte=F("start") + timedelta(minutes=MIN_DURATION))
                & Q(end__lte=F("start") + timedelta(minutes=MAX_DURATION)),
                name="appointment_duration_5_120",
            ),
            models.CheckConstraint(
                condition=~Q(status=AppointmentStatus.CANCELLED) | ~Q(cancel_reason=""),
                name="appointment_cancel_reason_required",
            ),
        ]

    def __str__(self) -> str:
        return f"{timezone.localtime(self.start):%d/%m/%Y %H:%M} · {self.get_status_display()}"

    @property
    def duration(self) -> int:
        """Length in minutes."""
        return int((self.end - self.start).total_seconds() // 60)


class AppointmentStatusHistory(models.Model):
    """One status change: who and when (EF-30, RG-12). Written only by the services, in the
    transaction of the change; never updated nor deleted. `from_status` is empty for the
    creation."""

    id = models.BigAutoField(primary_key=True)
    appointment = models.ForeignKey(
        Appointment, on_delete=models.PROTECT, related_name="status_history"
    )
    from_status = models.CharField(max_length=20, choices=AppointmentStatus.choices, blank=True)
    to_status = models.CharField(max_length=20, choices=AppointmentStatus.choices)
    changed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
    )
    changed_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["changed_at", "id"]
        verbose_name = "historique des statuts"

    def __str__(self) -> str:
        return f"{self.from_status or '∅'} → {self.to_status}"
