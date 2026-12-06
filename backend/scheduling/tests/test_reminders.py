"""E-mail reminders the day before at 18:00 (EF-66, M-17, T-56, D-30)."""

import smtplib
from collections.abc import Callable
from datetime import date, timedelta
from io import StringIO
from typing import Any

import pytest
from celery.schedules import crontab
from django.conf import settings
from django.core import mail
from django.core.management import call_command
from rest_framework.test import APIClient

from accounts.models import User
from audit.models import AuditAction, AuditEvent, AuditResult
from patients.models import Patient, PatientStatus
from patients.tests.factories import PatientFactory
from scheduling import services
from scheduling.models import Appointment, AppointmentStatus
from scheduling.tests.factories import AppointmentFactory, at, future_day
from settings_app.services import get_clinic

pytestmark = pytest.mark.django_db

S = AppointmentStatus
TODAY = date(2027, 3, 10)
TOMORROW = TODAY + timedelta(days=1)
NOW = at(18, 0, TODAY)  # the beat run: 18:00 Africa/Casablanca


@pytest.fixture(autouse=True)
def _clinic() -> None:
    clinic = get_clinic()
    clinic.name = "Cabinet Al Amal"
    clinic.address = "12 rue des Orangers, Casablanca"
    clinic.phone = "0522123456"
    clinic.save()


@pytest.fixture
def consenting() -> Callable[..., Patient]:
    count = iter(range(1000))

    def make(**fields: Any) -> Patient:
        n = next(count)
        values = {
            "first_name": "Youssef",
            "last_name": f"Amrani{n}",
            "email": f"patient{n}@exemple.test",
            "reminder_consent": True,
            **fields,
        }
        return PatientFactory.create(**values)

    return make


def _book(patient: Patient, doctor: User, hour: int, minute: int = 0, **fields: Any) -> Appointment:
    day = fields.pop("day", TOMORROW)
    return AppointmentFactory.create(
        patient=patient, doctor=doctor, start=at(hour, minute, day), **fields
    )


def _recipients() -> list[str]:
    return [message.to[0] for message in mail.outbox]


def test_ef66_sends_reminder_to_consenting_patient_for_tomorrow(
    consenting: Callable[..., Patient], doctor: User
) -> None:
    patient = consenting(first_name="Salma", last_name="Alaoui")
    _book(patient, doctor, 9, 30)

    run = services.send_tomorrow_reminders(NOW)

    assert run == services.ReminderRun(sent=1, failed=0)
    assert _recipients() == [patient.email]
    message = mail.outbox[0]
    assert message.subject == "Rappel : votre rendez-vous du 11/03/2027 à 09:30"
    assert message.from_email == settings.DEFAULT_FROM_EMAIL
    assert "Bonjour Salma Alaoui" in message.body
    assert "le 11/03/2027 à 09:30, avec le Dr Karim Benali" in message.body
    assert "Cabinet Al Amal, 12 rue des Orangers, Casablanca" in message.body
    assert "0522123456" in message.body


@pytest.mark.parametrize("status", [S.SCHEDULED, S.CONFIRMED])
def test_ef66_reminds_scheduled_and_confirmed_appointments(
    consenting: Callable[..., Patient], doctor: User, status: str
) -> None:
    _book(consenting(), doctor, 10, status=status)
    assert services.send_tomorrow_reminders(NOW).sent == 1


def test_ef66_skips_patient_without_consent(
    consenting: Callable[..., Patient], doctor: User
) -> None:
    _book(consenting(reminder_consent=False), doctor, 9)
    kept = consenting()
    _book(kept, doctor, 10)

    assert services.send_tomorrow_reminders(NOW).sent == 1
    assert _recipients() == [kept.email]


def test_ef66_skips_cancelled_appointment(consenting: Callable[..., Patient], doctor: User) -> None:
    _book(consenting(), doctor, 9, status=S.CANCELLED)

    assert services.send_tomorrow_reminders(NOW) == services.ReminderRun(sent=0, failed=0)
    assert mail.outbox == []
    assert not AuditEvent.objects.filter(action=AuditAction.REMINDER_SEND).exists()


@pytest.mark.parametrize("status", [S.NO_SHOW, S.DONE, S.ARRIVED, S.IN_CONSULTATION])
def test_ef66_skips_closed_or_started_appointments(
    consenting: Callable[..., Patient], doctor: User, status: str
) -> None:
    _book(consenting(), doctor, 9, status=status)
    assert services.send_tomorrow_reminders(NOW).sent == 0
    assert mail.outbox == []


def test_ef66_skips_archived_or_merged_patient_and_missing_email(
    consenting: Callable[..., Patient], doctor: User
) -> None:
    target = consenting()
    _book(consenting(status=PatientStatus.ARCHIVED), doctor, 9)
    _book(consenting(status=PatientStatus.MERGED, merged_into=target), doctor, 10)
    _book(consenting(email=""), doctor, 11)

    assert services.send_tomorrow_reminders(NOW).sent == 0
    assert mail.outbox == []


def test_ef66_only_tomorrow_in_casablanca_local_day(
    consenting: Callable[..., Patient], doctor: User, other_doctor: User
) -> None:
    today = consenting()
    first = consenting()
    last = consenting()
    after = consenting()
    _book(today, doctor, 19, day=TODAY)
    _book(first, doctor, 0, 0)  # 00:00 tomorrow: included
    _book(last, doctor, 23, 55)  # 23:55 tomorrow: included
    _book(after, other_doctor, 0, 0, day=TOMORROW + timedelta(days=1))  # excluded

    assert services.send_tomorrow_reminders(NOW).sent == 2
    assert _recipients() == [first.email, last.email]


def test_ef66_job_twice_sends_once(consenting: Callable[..., Patient], doctor: User) -> None:
    appointment = _book(consenting(), doctor, 9)

    assert services.send_tomorrow_reminders(NOW).sent == 1
    assert services.send_tomorrow_reminders(NOW).sent == 0

    assert len(mail.outbox) == 1
    appointment.refresh_from_db()
    assert appointment.reminder_sent_for == appointment.start


def test_ef66_resends_after_appointment_moved_to_new_time(
    consenting: Callable[..., Patient], doctor: User
) -> None:
    appointment = _book(consenting(), doctor, 9)
    services.send_tomorrow_reminders(NOW)
    new_start = at(11, 0, TOMORROW)
    Appointment.objects.filter(pk=appointment.pk).update(
        start=new_start, end=new_start + timedelta(minutes=20)
    )

    assert services.send_tomorrow_reminders(NOW).sent == 1
    assert len(mail.outbox) == 2
    assert "à 11:00" in mail.outbox[1].subject


def test_ef66_audit_event_per_send_without_clinical_content(
    consenting: Callable[..., Patient], doctor: User
) -> None:
    patient = consenting()
    appointment = _book(patient, doctor, 9, reason="Douleurs thoraciques")
    _book(consenting(), doctor, 10)

    services.send_tomorrow_reminders(NOW)

    events = AuditEvent.objects.filter(action=AuditAction.REMINDER_SEND).order_by("id")
    assert events.count() == 2
    event = events[0]
    assert event.actor is None
    assert event.result == AuditResult.SUCCESS
    assert event.resource_type == "scheduling.appointment"
    assert event.resource_id == str(appointment.pk)
    assert event.details == {
        "channel": "email",
        "patient_id": str(patient.pk),
        "start": appointment.start.isoformat(),
    }
    assert "Douleurs" not in str(event.details)
    assert "Douleurs" not in mail.outbox[0].body
    assert "Douleurs" not in mail.outbox[0].subject


def test_ef66_smtp_failure_audited_released_and_others_still_sent(
    consenting: Callable[..., Patient], doctor: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    broken = consenting()
    fine = consenting()
    failing = _book(broken, doctor, 9)
    _book(fine, doctor, 10)
    real_send = services.send_mail

    def flaky(subject: str, body: str, sender: str, to: list[str], **kw: Any) -> int:
        if to == [broken.email]:
            raise smtplib.SMTPRecipientsRefused({broken.email: (550, b"refused")})
        return real_send(subject, body, sender, to, **kw)

    monkeypatch.setattr(services, "send_mail", flaky)

    assert services.send_tomorrow_reminders(NOW) == services.ReminderRun(sent=1, failed=1)
    assert _recipients() == [fine.email]
    failing.refresh_from_db()
    assert failing.reminder_sent_for is None  # released: the next run retries it
    failure = AuditEvent.objects.get(action=AuditAction.REMINDER_SEND, result=AuditResult.FAILURE)
    assert failure.resource_id == str(failing.pk)
    assert failure.details["error"] == "smtp_error"
    assert broken.email not in str(failure.details)

    monkeypatch.setattr(services, "send_mail", real_send)
    assert services.send_tomorrow_reminders(NOW).sent == 1
    assert _recipients() == [fine.email, broken.email]


def test_ef66_reminder_marker_not_exposed_by_the_api(
    consenting: Callable[..., Patient], doctor: User, client_for: Callable[[User], APIClient]
) -> None:
    appointment = _book(consenting(), doctor, 9)
    services.send_tomorrow_reminders(NOW)

    response = client_for(doctor).get(f"/api/appointments/{appointment.pk}")

    assert response.status_code == 200
    assert "reminder_sent_for" not in response.json()


def test_ef66_beat_runs_daily_at_18h_casablanca_with_expiry() -> None:
    from config.celery import app
    from scheduling import tasks  # noqa: F401 - registers the task

    entry = settings.CELERY_BEAT_SCHEDULE["appointment-reminders"]
    assert entry["task"] == "scheduling.send_appointment_reminders"
    assert entry["task"] in app.tasks
    assert entry["schedule"] == crontab(hour=18, minute=0)
    assert entry["options"]["expires"] <= 6 * 3600  # never past midnight
    assert settings.CELERY_TIMEZONE == "Africa/Casablanca"
    assert app.conf.timezone == "Africa/Casablanca"


def test_ef66_celery_task_runs_the_service(
    consenting: Callable[..., Patient], doctor: User
) -> None:
    from scheduling.tasks import send_appointment_reminders

    AppointmentFactory.create(patient=consenting(), doctor=doctor, start=at(9, 0, future_day(1)))

    assert send_appointment_reminders.delay().get() == 1  # eager in tests
    assert len(mail.outbox) == 1


def test_ef66_management_command_reports_count(
    consenting: Callable[..., Patient], doctor: User
) -> None:
    AppointmentFactory.create(patient=consenting(), doctor=doctor, start=at(9, 0, future_day(1)))
    out = StringIO()

    call_command("send_reminders", stdout=out)

    assert out.getvalue().strip() == "Rappels envoyés : 1 · échecs : 0"
    assert len(mail.outbox) == 1


def test_ef66_unexpected_send_error_releases_claim_and_continues(
    consenting: Callable[..., Patient], doctor: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    broken = consenting()
    fine = consenting()
    failing = _book(broken, doctor, 9)
    _book(fine, doctor, 10)
    real_send = services.send_mail

    def bad_header(subject: str, body: str, sender: str, to: list[str], **kw: Any) -> int:
        if to == [broken.email]:
            raise ValueError("Header values may not contain linefeed or carriage return")
        return real_send(subject, body, sender, to, **kw)

    monkeypatch.setattr(services, "send_mail", bad_header)

    assert services.send_tomorrow_reminders(NOW) == services.ReminderRun(sent=1, failed=1)
    failing.refresh_from_db()
    assert failing.reminder_sent_for is None
    failure = AuditEvent.objects.get(action=AuditAction.REMINDER_SEND, result=AuditResult.FAILURE)
    assert failure.details["error"] == "send_error"
