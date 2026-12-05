"""KPI formulas of the dashboards (cahier §5.9, EF-52 → EF-55, CA-09).

Service module: plain functions of a period and an optional doctor, no request, no role.
Every indicator follows the §5.9 table word for word:

| Indicator                 | Formula (over the filtered period)                                |
| ------------------------- | ----------------------------------------------------------------- |
| Rendez-vous planifiés     | appointments dated in the period, except « Annulé »               |
| Consultations réalisées   | consultations finalized in the period                             |
| Taux d’absence            | Absents / (Terminés + Absents)                                    |
| Taux d’annulation         | Annulés / every appointment of the period                         |
| Chiffre d’affaires        | issued invoices - issued credit notes, by issue date              |
| Encaissements             | sum of the payments, by payment date                              |
| Impayés                   | remaining of the issued invoices not settled, today               |
| Attente moyenne           | mean of (call time - arrival time)                                |

A period is a range of Africa/Casablanca days, both ends included. The doctor filter reads
`Appointment.doctor`, `Consultation.doctor`, and for money the doctor of the invoiced
consultation: an invoice without a consultation is counted only when no doctor is chosen.

Values are exact strings: counts as integers, amounts as Decimal with 2 places (MAD), rates
as a percentage with 1 decimal (ROUND_HALF_UP) together with their numerator and denominator,
the mean wait in minutes with 1 decimal. A rate or mean without data is null.
"""

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from enum import StrEnum
from typing import Any

from django.db.models import Avg, Count, DurationField, ExpressionWrapper, F, Q, QuerySet, Sum
from django.db.models.functions import TruncMonth
from django.utils import timezone

from accounts.models import User
from billing.models import ZERO, CreditNote, Invoice, Payment
from billing.services import OPEN_STATUSES, money
from consultations.models import Consultation, ConsultationStatus
from scheduling.models import Appointment, AppointmentStatus
from scheduling.services import day_bounds

ONE_DECIMAL = Decimal("0.1")
TREND_MONTHS = 12


class PeriodKey(StrEnum):
    TODAY = "today"
    LAST_7_DAYS = "7d"
    LAST_30_DAYS = "30d"
    MONTH = "month"
    YEAR = "year"
    CUSTOM = "custom"


PERIOD_LABELS: dict[str, str] = {
    PeriodKey.TODAY: "Aujourd’hui",
    PeriodKey.LAST_7_DAYS: "7 derniers jours",
    PeriodKey.LAST_30_DAYS: "30 derniers jours",
    PeriodKey.MONTH: "Mois en cours",
    PeriodKey.YEAR: "Année en cours",
    PeriodKey.CUSTOM: "Période personnalisée",
}


class Unit(StrEnum):
    COUNT = "count"
    PERCENT = "percent"
    AMOUNT = "amount"  # MAD
    MINUTES = "minutes"


@dataclass(frozen=True)
class Period:
    key: str
    start: date
    end: date  # included

    @property
    def bounds(self) -> tuple[datetime, datetime]:
        """[start 00:00, day after end 00:00[ in Africa/Casablanca, as aware datetimes."""
        return day_bounds(self.start)[0], day_bounds(self.end)[1]


def resolve_period(
    key: str, today: date, start: date | None = None, end: date | None = None
) -> Period:
    """The days of a period filter (EF-54). « Mois » and « Année » run up to today; a custom
    period comes validated (`DashboardQuerySerializer`)."""
    if key == PeriodKey.CUSTOM:
        if start is None or end is None:
            raise ValueError("A custom period needs a start and an end.")
        return Period(key, start, end)
    starts = {
        PeriodKey.TODAY: today,
        PeriodKey.LAST_7_DAYS: today - timedelta(days=6),
        PeriodKey.LAST_30_DAYS: today - timedelta(days=29),
        PeriodKey.MONTH: today.replace(day=1),
        PeriodKey.YEAR: today.replace(month=1, day=1),
    }
    return Period(key, starts[PeriodKey(key)], today)


@dataclass(frozen=True)
class Kpi:
    key: str
    label: str
    formula: str  # shown on hover (EF-55)
    unit: str
    value: str | None
    numerator: int | None = None
    denominator: int | None = None


@dataclass(frozen=True)
class Definition:
    label: str
    formula: str
    unit: str

    def kpi(
        self, key: str, value: Any, numerator: int | None = None, den: int | None = None
    ) -> Kpi:
        return Kpi(key, self.label, self.formula, self.unit, _text(value), numerator, den)


# The §5.9 table (manager dashboard, EF-54), in its order.
DEFINITIONS: dict[str, Definition] = {
    "appointments_planned": Definition(
        "Rendez-vous planifiés",
        "Rendez-vous dont la date est dans la période, hors « Annulé »",
        Unit.COUNT,
    ),
    "consultations_done": Definition(
        "Consultations réalisées", "Consultations finalisées dans la période", Unit.COUNT
    ),
    "no_show_rate": Definition("Taux d’absence", "Absents ÷ (Terminés + Absents)", Unit.PERCENT),
    "cancellation_rate": Definition(
        "Taux d’annulation", "Annulés ÷ tous les rendez-vous de la période", Unit.PERCENT
    ),
    "revenue": Definition(
        "Chiffre d’affaires facturé",
        "Factures émises − avoirs émis, par date d’émission",  # noqa: RUF001 - cahier §5.9
        Unit.AMOUNT,
    ),
    "collected": Definition(
        "Encaissements", "Somme des paiements, par date de paiement", Unit.AMOUNT
    ),
    "unpaid": Definition(
        "Impayés",
        "Reste à payer des factures émises non soldées, à la date du jour",
        Unit.AMOUNT,
    ),
    "average_wait": Definition(
        "Attente moyenne",
        "Moyenne de (heure d’appel − heure d’arrivée)",  # noqa: RUF001 - cahier §5.9
        Unit.MINUTES,
    ),
}


def _text(value: Any) -> str | None:
    return None if value is None else str(value)


def percent(numerator: int, denominator: int) -> Decimal | None:
    if not denominator:
        return None
    return (Decimal(100 * numerator) / Decimal(denominator)).quantize(ONE_DECIMAL, ROUND_HALF_UP)


def _sum(queryset: QuerySet[Any], name: str) -> Decimal:
    total = queryset.aggregate(total=Sum(name))["total"]
    return money(total if total is not None else ZERO)


# --- Filtered querysets ---------------------------------------------------------------------


def appointments(period: Period, doctor: User | None = None) -> QuerySet[Appointment]:
    start, end = period.bounds
    queryset = Appointment.objects.filter(start__gte=start, start__lt=end)
    return queryset.filter(doctor=doctor) if doctor else queryset


def finalized_consultations(period: Period, doctor: User | None = None) -> QuerySet[Consultation]:
    start, end = period.bounds
    queryset = Consultation.objects.filter(
        status=ConsultationStatus.FINALIZED, finalized_at__gte=start, finalized_at__lt=end
    )
    return queryset.filter(doctor=doctor) if doctor else queryset


def _invoices(doctor: User | None) -> QuerySet[Invoice]:
    queryset = Invoice.objects.all()
    return queryset.filter(consultation__doctor=doctor) if doctor else queryset


def _credit_notes(doctor: User | None) -> QuerySet[CreditNote]:
    queryset = CreditNote.objects.all()
    return queryset.filter(invoice__consultation__doctor=doctor) if doctor else queryset


def _payments(doctor: User | None) -> QuerySet[Payment]:
    queryset = Payment.objects.all()
    return queryset.filter(invoice__consultation__doctor=doctor) if doctor else queryset


# --- Indicators -----------------------------------------------------------------------------


@dataclass(frozen=True)
class AppointmentCounts:
    total: int
    cancelled: int
    done: int
    no_show: int

    @property
    def planned(self) -> int:
        return self.total - self.cancelled


def appointment_counts(period: Period, doctor: User | None = None) -> AppointmentCounts:
    counts = appointments(period, doctor).aggregate(
        total=Count("pk"),
        cancelled=Count("pk", filter=Q(status=AppointmentStatus.CANCELLED)),
        done=Count("pk", filter=Q(status=AppointmentStatus.DONE)),
        no_show=Count("pk", filter=Q(status=AppointmentStatus.NO_SHOW)),
    )
    return AppointmentCounts(**counts)


def revenue(period: Period, doctor: User | None = None) -> Decimal:
    """Σ totals of the invoices issued in the period - Σ credit notes issued in the period."""
    start, end = period.bounds
    issued = _sum(_invoices(doctor).filter(issued_at__gte=start, issued_at__lt=end), "total")
    credited = _sum(_credit_notes(doctor).filter(issued_at__gte=start, issued_at__lt=end), "amount")
    return issued - credited


def collected(period: Period, doctor: User | None = None) -> Decimal:
    """Σ payments dated in the period (refunds are reported by the cash closing, EF-51)."""
    return _sum(_payments(doctor).filter(paid_on__range=(period.start, period.end)), "amount")


def unpaid(doctor: User | None = None) -> tuple[Decimal, int]:
    """Σ remaining of the issued invoices not settled, and how many, today."""
    open_invoices = _invoices(doctor).filter(status__in=OPEN_STATUSES)
    result = open_invoices.aggregate(total=Sum("remaining"), count=Count("pk"))
    return money(result["total"] or ZERO), result["count"]


def average_wait_minutes(period: Period, doctor: User | None = None) -> Decimal | None:
    """Mean of (called_at - arrived_at) over the period's appointments that have both."""
    wait = ExpressionWrapper(F("called_at") - F("arrived_at"), output_field=DurationField())
    mean = (
        appointments(period, doctor)
        .filter(arrived_at__isnull=False, called_at__isnull=False)
        .aggregate(mean=Avg(wait))["mean"]
    )
    if mean is None:
        return None
    seconds = Decimal(mean.days * 86400 + mean.seconds) + Decimal(mean.microseconds) / 10**6
    return (seconds / 60).quantize(ONE_DECIMAL, ROUND_HALF_UP)


def manager_kpis(period: Period, doctor: User | None = None) -> list[Kpi]:
    """The eight indicators of §5.9 (EF-54)."""
    counts = appointment_counts(period, doctor)
    absent_base = counts.done + counts.no_show
    unpaid_amount, _ = unpaid(doctor)
    d = DEFINITIONS
    return [
        d["appointments_planned"].kpi("appointments_planned", counts.planned),
        d["consultations_done"].kpi(
            "consultations_done", finalized_consultations(period, doctor).count()
        ),
        d["no_show_rate"].kpi(
            "no_show_rate", percent(counts.no_show, absent_base), counts.no_show, absent_base
        ),
        d["cancellation_rate"].kpi(
            "cancellation_rate",
            percent(counts.cancelled, counts.total),
            counts.cancelled,
            counts.total,
        ),
        d["revenue"].kpi("revenue", revenue(period, doctor)),
        d["collected"].kpi("collected", collected(period, doctor)),
        d["unpaid"].kpi("unpaid", unpaid_amount),
        d["average_wait"].kpi("average_wait", average_wait_minutes(period, doctor)),
    ]


# --- Monthly trend (EF-54) ------------------------------------------------------------------


@dataclass
class TrendPoint:
    month: str  # AAAA-MM
    appointments_planned: int = 0
    consultations_done: int = 0
    revenue: Decimal = field(default=ZERO)
    collected: Decimal = field(default=ZERO)


def _month_start(day: date, months_back: int) -> date:
    index = day.year * 12 + day.month - 1 - months_back
    return date(index // 12, index % 12 + 1, 1)


def _month_key(value: date | datetime) -> str:
    if isinstance(value, datetime):
        value = timezone.localtime(value)
    return f"{value.year:04d}-{value.month:02d}"


def _by_month(queryset: QuerySet[Any], date_field: str, total: Any) -> dict[str, Any]:
    zone = timezone.get_current_timezone()
    is_date = queryset.model._meta.get_field(date_field).get_internal_type() == "DateField"
    month = TruncMonth(date_field) if is_date else TruncMonth(date_field, tzinfo=zone)
    rows = queryset.order_by().annotate(month=month).values("month").annotate(value=total)
    return {_month_key(row["month"]): row["value"] for row in rows}


def monthly_trend(end: date, doctor: User | None = None) -> list[TrendPoint]:
    """The 12 calendar months ending with the month of `end`, whole months, oldest first."""
    first = _month_start(end, TREND_MONTHS - 1)
    last = _month_start(end, -1) - timedelta(days=1)
    window = Period(PeriodKey.CUSTOM, first, last)
    start_at, end_at = window.bounds
    planned = _by_month(
        appointments(window, doctor).exclude(status=AppointmentStatus.CANCELLED),
        "start",
        Count("pk"),
    )
    done = _by_month(finalized_consultations(window, doctor), "finalized_at", Count("pk"))
    issued = _by_month(
        _invoices(doctor).filter(issued_at__gte=start_at, issued_at__lt=end_at),
        "issued_at",
        Sum("total"),
    )
    credited = _by_month(
        _credit_notes(doctor).filter(issued_at__gte=start_at, issued_at__lt=end_at),
        "issued_at",
        Sum("amount"),
    )
    paid = _by_month(
        _payments(doctor).filter(paid_on__range=(first, last)), "paid_on", Sum("amount")
    )
    points = []
    for back in range(TREND_MONTHS - 1, -1, -1):
        key = _month_key(_month_start(end, back))
        points.append(
            TrendPoint(
                month=key,
                appointments_planned=planned.get(key, 0),
                consultations_done=done.get(key, 0),
                revenue=money(issued.get(key, ZERO) - credited.get(key, ZERO)),
                collected=money(paid.get(key, ZERO)),
            )
        )
    return points
