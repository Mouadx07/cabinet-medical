"""Celery tasks of the agenda (T-56, D-30). Scheduled by `CELERY_BEAT_SCHEDULE`."""

from celery import shared_task

from scheduling import services


@shared_task(name="scheduling.send_appointment_reminders")
def send_appointment_reminders() -> int:
    """EF-66: tomorrow's e-mail reminders (beat, every day at 18:00 Africa/Casablanca)."""
    return services.send_tomorrow_reminders().sent
