"""The seed agenda as forecast rows, without a database (fictitious data only, D-49)."""

import uuid
from datetime import date, datetime, time

from django.utils import timezone

from common.seed_agenda import booked_at, patient_profiles, plan, status_on
from predictions.services import AppointmentRow

NAMESPACE = uuid.UUID("6f1c2a54-0d3e-4b7a-9a51-2f8e6b1c9d01")


def seed_rows(today: date) -> list[AppointmentRow]:
    """Every demo appointment of `plan(today)` with the status and booking time the seed
    gives it on that day."""
    profiles = patient_profiles()
    rows = []
    for slot in plan(today):
        profile = profiles[slot.patient_number]
        rows.append(
            AppointmentRow(
                id=uuid.uuid5(NAMESPACE, f"appointment:{slot.key}"),
                doctor_id=uuid.uuid5(NAMESPACE, f"doctor:{slot.doctor_key}"),
                patient_id=uuid.uuid5(NAMESPACE, f"patient:{slot.patient_number}"),
                start=slot.start,
                end=slot.end,
                created_at=booked_at(slot, today),
                status=str(status_on(slot, today)),
                type_label=slot.type_label,
                birth_date=profile.birth_date,
                reminder_consent=profile.reminder_consent,
            )
        )
    return rows


def end_of(day: date) -> datetime:
    return timezone.make_aware(datetime.combine(day, time(23, 59)))
