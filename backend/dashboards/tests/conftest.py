"""CA-09 reference dataset: every KPI of §5.9 has a known expected value (T-42).

« Today » is Monday 15 June 2026, 11:00 in Africa/Casablanca (UTC+1 in June). The default
manager period (« month ») is therefore 01/06/2026 → 15/06/2026.

Appointments (w = called_at - arrived_at, in minutes):

| #  | doctor | local start      | status          | w  | in June 1-15 |
| -- | ------ | ---------------- | --------------- | -- | ------------ |
| 1  | A      | 02/06 09:00      | done            | 15 | yes          |
| 2  | A      | 02/06 10:00      | done            | 25 | yes          |
| 3  | A      | 03/06 09:00      | no_show         |    | yes          |
| 4  | A      | 04/06 09:00      | cancelled       |    | yes          |
| 5  | A      | 15/06 10:00      | arrived         |    | yes          |
| 6  | A      | 15/06 14:00      | confirmed       |    | yes          |
| 7  | B      | 05/06 09:00      | done            | 5  | yes          |
| 8  | B      | 06/06 09:00      | no_show         |    | yes          |
| 9  | B      | 07/06 09:00      | cancelled       |    | yes          |
| 10 | B      | 15/06 09:00      | in_consultation | 12 | yes          |
| 11 | A      | 31/05 23:30      | done            | 20 | no           |
| 12 | B      | 16/06 00:10      | scheduled       |    | no           |
| 13 | A      | 10/04 09:00      | done            |    | no           |
| 14 | B      | 01/06 00:30      | done            |    | yes (UTC: 31/05 23:30) |
| 15 | B      | 15/06 16:00      | cancelled       |    | yes          |

Consultations: c1 A 02/06 09:30 (P1), c2 A 02/06 10:40 (P2), c3 B 05/06 09:20 (P3), c4 A
31/05 23:50 (P1), c5 A draft, c6 A 15/06 10:30 (P1), c7 A 10/04 (P5) — finalized unless said.

Invoices (amounts in MAD, dates local):

| inv | consult. | total | issued       | payments                 | credit notes   | remaining |
| --- | -------- | ----- | ------------ | ------------------------ | -------------- | --------- |
| i1  | c1 (A)   | 300   | 02/06 12:00  | 300 on 02/06             |                | 0         |
| i2  | c2 (A)   | 200   | 03/06 09:00  | 50 on 10/06, 25 on 15/06 |                | 125       |
| i3  | c3 (B)   | 400   | 05/06 10:00  |                          | 100 on 08/06   | 300       |
| i4  | none     | 150   | 09/06 09:00  | 150 on 12/06             |                | 0         |
| i5  | c4 (A)   | 250   | 31/05 23:55  | 100 on 01/06             | 50 on 01/06    | 100       |
| i6  | c6 (A)   | 500   | draft        |                          |                | -         |
| i7  | c7 (A)   | 120   | 10/04 10:00  | 120 on 10/04             |                | 0         |
"""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import Decimal

import pytest
from django.utils import timezone

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from billing import services as billing
from billing.models import Invoice
from consultations.models import Consultation, ConsultationStatus
from consultations.tests.factories import ConsultationFactory
from patients.models import Patient
from patients.tests.factories import PatientFactory
from scheduling.models import AppointmentStatus
from scheduling.tests.factories import AppointmentFactory
from settings_app.tests.factories import ActFactory

TODAY = date(2026, 6, 15)


def june(day: int) -> date:
    return date(2026, 6, day)


def at(day: date, hour: int, minute: int = 0) -> datetime:
    """An aware Africa/Casablanca datetime."""
    return timezone.make_aware(
        datetime.combine(day, time(hour, minute)), timezone.get_current_timezone()
    )


class Clock:
    """`timezone.now()` under the test's control (issue dates, « today »)."""

    def __init__(self, now: datetime) -> None:
        self.now = now

    def __call__(self) -> datetime:
        return self.now


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> Clock:
    current = Clock(at(TODAY, 11))
    monkeypatch.setattr(timezone, "now", current)
    return current


@dataclass
class Reference:
    doctor_a: User
    doctor_b: User
    secretary: User
    manager: User
    admin: User


def _appointment(
    doctor: User, start: datetime, status: str, wait: tuple[int, int] | None = None
) -> None:
    arrived = called = None
    if wait is not None:
        arrived = start - timedelta(minutes=wait[0])
        called = arrived + timedelta(minutes=wait[1])
    AppointmentFactory.create(
        doctor=doctor, start=start, status=status, arrived_at=arrived, called_at=called
    )


def _consultation(doctor: User, patient: Patient, finalized_at: datetime | None) -> Consultation:
    if finalized_at is None:
        return ConsultationFactory.create(doctor=doctor, patient=patient)
    return ConsultationFactory.create(
        doctor=doctor,
        patient=patient,
        status=ConsultationStatus.FINALIZED,
        date=finalized_at - timedelta(minutes=20),
        finalized_at=finalized_at,
    )


def _invoice(
    clock: Clock,
    actor: User,
    price: str,
    issued: datetime | None,
    consultation: Consultation | None = None,
) -> Invoice:
    patient = consultation.patient if consultation else PatientFactory.create()
    invoice = billing.create_draft(
        actor,
        patient,
        consultation=consultation,
        lines=[{"act": ActFactory.create(price=Decimal(price))}],
    )
    if issued is None:
        return invoice
    clock.now = issued
    return billing.issue(actor, invoice, invoice.version)


def _pay(clock: Clock, actor: User, invoice: Invoice, amount: str, day: date) -> None:
    clock.now = at(day, 18)
    billing.record_payment(actor, invoice, amount=Decimal(amount), mode="cash", paid_on=day)


def _credit(clock: Clock, actor: User, invoice: Invoice, amount: str, moment: datetime) -> None:
    clock.now = moment
    billing.issue_credit_note(actor, invoice, amount=Decimal(amount), reason="Erreur de tarif")


@pytest.fixture
def reference(db: None, clock: Clock) -> Reference:
    a = UserFactory.create(role=Role.MEDECIN, first_name="Amina", last_name="Alaoui")
    b = UserFactory.create(role=Role.MEDECIN, first_name="Brahim", last_name="Bennani")
    ref = Reference(
        doctor_a=a,
        doctor_b=b,
        secretary=UserFactory.create(role=Role.SECRETAIRE),
        manager=UserFactory.create(role=Role.RESPONSABLE),
        admin=UserFactory.create(role=Role.ADMIN),
    )
    s = AppointmentStatus
    # Appointments 1 → 15 (module docstring).
    _appointment(a, at(june(2), 9), s.DONE, (10, 15))
    _appointment(a, at(june(2), 10), s.DONE, (5, 25))
    _appointment(a, at(june(3), 9), s.NO_SHOW)
    _appointment(a, at(june(4), 9), s.CANCELLED)
    _appointment(a, at(june(15), 10), s.ARRIVED)
    _appointment(a, at(june(15), 14), s.CONFIRMED)
    _appointment(b, at(june(5), 9), s.DONE, (5, 5))
    _appointment(b, at(june(6), 9), s.NO_SHOW)
    _appointment(b, at(june(7), 9), s.CANCELLED)
    _appointment(b, at(june(15), 9), s.IN_CONSULTATION, (20, 12))
    _appointment(a, at(date(2026, 5, 31), 23, 30), s.DONE, (30, 20))
    _appointment(b, at(june(16), 0, 10), s.SCHEDULED)
    _appointment(a, at(date(2026, 4, 10), 9), s.DONE)
    _appointment(b, at(june(1), 0, 30), s.DONE)
    _appointment(b, at(june(15), 16), s.CANCELLED)

    p1, p2, p3 = PatientFactory.create(), PatientFactory.create(), PatientFactory.create()
    c1 = _consultation(a, p1, at(june(2), 9, 30))
    c2 = _consultation(a, p2, at(june(2), 10, 40))
    c3 = _consultation(b, p3, at(june(5), 9, 20))
    c4 = _consultation(a, p1, at(date(2026, 5, 31), 23, 50))
    _consultation(a, p2, None)  # c5: draft
    c6 = _consultation(a, p1, at(june(15), 10, 30))
    c7 = _consultation(a, PatientFactory.create(), at(date(2026, 4, 10), 9, 30))

    sec = ref.secretary
    i1 = _invoice(clock, sec, "300.00", at(june(2), 12), c1)
    _pay(clock, sec, i1, "300.00", june(2))
    i2 = _invoice(clock, sec, "200.00", at(june(3), 9), c2)
    _pay(clock, sec, i2, "50.00", june(10))
    _pay(clock, sec, i2, "25.00", june(15))
    i3 = _invoice(clock, sec, "400.00", at(june(5), 10), c3)
    _credit(clock, sec, i3, "100.00", at(june(8), 10))
    i4 = _invoice(clock, sec, "150.00", at(june(9), 9))
    _pay(clock, sec, i4, "150.00", june(12))
    i5 = _invoice(clock, sec, "250.00", at(date(2026, 5, 31), 23, 55), c4)
    _pay(clock, sec, i5, "100.00", june(1))
    _credit(clock, sec, i5, "50.00", at(june(1), 8))
    _invoice(clock, sec, "500.00", None, c6)  # i6: draft
    i7 = _invoice(clock, sec, "120.00", at(date(2026, 4, 10), 10), c7)
    _pay(clock, sec, i7, "120.00", date(2026, 4, 10))

    clock.now = at(TODAY, 11)
    return ref
