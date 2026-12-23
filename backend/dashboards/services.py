"""Launcher "Aujourd’hui" cards (D-42, cahier §9.3) and systray notifications (D-04).

Both are computed on request, with no model of their own (D-04). Each card or notification
names the matrix action of the data it shows, and is only computed for a user that action
allows: the matrix stays the single place where roles are checked.

A provider returns `None` while the data it reads is not built yet. The card then has a
null value (the launcher shows "—"), and the notification is left out. Each later task
fills the provider of the data it builds:

- appointments_today, no_show_rate, appointments_to_confirm: scheduling (T-26, done)
- waiting_room, arrived_patients: waiting room (T-28, filled in T-59)
- drafts_to_finalize, stale_drafts: consultations (T-30, done)
- to_invoice, collected_month, unpaid: billing (T-40, done)
- services (API, database, cache, AI, Ollama, mail): system health (T-42, `health`);
  last_backup: backups (T-49, done)

Cards and notifications carry counts and amounts only, never clinical content.

The dashboards app (EF-52 → EF-56, T-42) is served below the launcher part: one activity
dashboard per role (`ACTIVITY_DASHBOARDS`), its CSV export, and the system health. The
formulas live in `dashboards.kpis`, the probes in `dashboards.health`.
"""

import csv
import io
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any
from uuid import UUID

from django.db.models import Count, Q
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from accounts.models import Role, User
from audit.models import AuditAction, AuditResult
from audit.services import log
from billing import services as billing
from common.permissions_matrix import Perm, permission_for
from consultations.models import Consultation, ConsultationStatus
from dashboards import health, kpis
from dashboards.kpis import Definition, Kpi, Period, PeriodKey, Unit
from documents.templatetags.pdf_format import NBSP, mad
from scheduling.models import Appointment, AppointmentStatus
from scheduling.services import UPCOMING_STATUSES, day_bounds


@dataclass(frozen=True)
class CardValue:
    value: str
    detail: str | None = None


@dataclass(frozen=True)
class Card:
    key: str
    app: str  # frontend app id the card opens
    action: str  # matrix action of the data the card shows
    compute: Callable[[User], CardValue | None]


@dataclass(frozen=True)
class Notice:
    key: str
    app: str
    roles: frozenset[str]
    action: str
    count: Callable[[User], int | None]


def _plural(count: int, singular: str, plural: str) -> str:
    return f"{count} {singular if count <= 1 else plural}"


# --- Agenda (T-26) ---------------------------------------------------------------------------

NO_SHOW_WINDOW_DAYS = 30  # mockup « Sur les 30 derniers jours »


def appointments_today_card(user: User) -> CardValue:
    """Today's non-cancelled appointments. Doctor (own agenda): the next one; secretary: how
    many are still « Planifié » (mockups Lanceur / Lanceur-secretaire, D-42)."""
    start, end = day_bounds(timezone.localdate())
    today = Appointment.objects.filter(start__gte=start, start__lt=end).exclude(
        status=AppointmentStatus.CANCELLED
    )
    if user.has_role(Role.MEDECIN):
        today = today.filter(doctor=user)
    count = today.count()
    if not count:
        return CardValue("0", "Aucun rendez-vous aujourd’hui")
    if not user.has_role(Role.MEDECIN):
        to_confirm = today.filter(status=AppointmentStatus.SCHEDULED).count()
        detail = f"{to_confirm} encore à confirmer" if to_confirm else "Tous confirmés"
        return CardValue(str(count), detail)
    upcoming = (
        today.filter(start__gte=timezone.now(), status__in=UPCOMING_STATUSES)
        .select_related("patient")
        .order_by("start")
        .first()
    )
    if upcoming is None:
        return CardValue(str(count), "Plus aucun rendez-vous à venir aujourd’hui")
    patient = upcoming.patient
    moment = timezone.localtime(upcoming.start)
    return CardValue(
        str(count), f"Prochain : {moment:%H:%M} · {patient.first_name} {patient.last_name}"
    )


def no_show_rate_card(user: User) -> CardValue:
    """Cahier §5.9: Absents ÷ (Terminés + Absents), over the last 30 days."""
    since = timezone.now() - timedelta(days=NO_SHOW_WINDOW_DAYS)
    counts = Appointment.objects.filter(start__gte=since, start__lt=timezone.now()).aggregate(
        absent=Count("pk", filter=Q(status=AppointmentStatus.NO_SHOW)),
        done=Count("pk", filter=Q(status=AppointmentStatus.DONE)),
    )
    total = counts["absent"] + counts["done"]
    if not total:
        return CardValue("—", "Aucun rendez-vous sur les 30 derniers jours")
    rate = f"{100 * counts['absent'] / total:.1f}".replace(".", ",")
    return CardValue(f"{rate}\u00a0%", "Sur les 30 derniers jours")


# --- Waiting room (T-28) ---------------------------------------------------------------------


def _waiting_today(user: User) -> Any:
    """Today's patients « Arrivé »; a doctor sees only those arrived for them (D-04)."""
    start, end = day_bounds(timezone.localdate())
    waiting = Appointment.objects.filter(
        start__gte=start, start__lt=end, status=AppointmentStatus.ARRIVED
    )
    if user.has_role(Role.MEDECIN):
        waiting = waiting.filter(doctor=user)
    return waiting


def _wait(minutes: int) -> str:
    """« 18 min », « 2 h 05 » (same reading as the waiting-room timer)."""
    if minutes < 60:
        return f"{minutes} min"
    return f"{minutes // 60} h {minutes % 60:02d}"


def waiting_room_card(user: User) -> CardValue:
    """EF-31: patients waiting now and the longest wait (mockups Lanceur, Lanceur-secretaire:
    « 2 · Attente la plus longue : 18 min »)."""
    waiting = _waiting_today(user)
    count = waiting.count()
    if not count:
        return CardValue("0", "Aucun patient en attente")
    first = waiting.exclude(arrived_at=None).order_by("arrived_at").first()
    if first is None or first.arrived_at is None:
        return CardValue(str(count), None)
    minutes = max(int((timezone.now() - first.arrived_at).total_seconds() // 60), 0)
    return CardValue(str(count), f"Attente la plus longue : {_wait(minutes)}")


def arrived_patients_count(user: User) -> int:
    """D-04: the doctor's patients « Arrivé » today."""
    return int(_waiting_today(user).count())


def appointments_to_confirm_count(user: User) -> int:
    """D-04: tomorrow's appointments still « Planifié »."""
    start, end = day_bounds(timezone.localdate() + timedelta(days=1))
    return Appointment.objects.filter(
        start__gte=start, start__lt=end, status=AppointmentStatus.SCHEDULED
    ).count()


# --- Consultations (T-30) --------------------------------------------------------------------

STALE_DRAFT_AGE = timedelta(hours=24)  # D-04


def _own_drafts(user: User) -> Any:
    return Consultation.objects.filter(doctor=user, status=ConsultationStatus.DRAFT)


def drafts_to_finalize_card(user: User) -> CardValue:
    """The doctor's drafts; detail: the oldest one (mockup Lanceur, D-42)."""
    drafts = _own_drafts(user)
    oldest = drafts.select_related("patient").order_by("date", "created_at").first()
    if oldest is None:
        return CardValue("0", "Aucun brouillon en attente")
    count = drafts.count()
    patient = oldest.patient
    day = timezone.localtime(oldest.date)
    return CardValue(
        str(count), f"Consultation du {day:%d/%m} · {patient.first_name} {patient.last_name}"
    )


def stale_drafts_count(user: User) -> int:
    """D-04: the doctor's drafts not finalised for more than 24 h."""
    return _own_drafts(user).filter(created_at__lt=timezone.now() - STALE_DRAFT_AGE).count()


def services_card(user: User) -> CardValue:
    """The services of the system health (EF-56) that are up, out of all of them."""
    services = health.check_services()
    total = len(services)
    up = sum(1 for service in services if service["status"] == health.ServiceStatus.UP)
    if up == total:
        detail = "Tous opérationnels"
    else:
        detail = _plural(total - up, "service indisponible", "services indisponibles")
    return CardValue(f"{up} / {total}", detail)


RESTORE_DETAILS = {
    True: "Restauration vérifiée",
    False: "Échec de la vérification de restauration",
    None: "Restauration non vérifiée",
}


def last_backup_card(user: User) -> CardValue:
    """Date of the newest `make backup` (T-49, ENF-24) and the verdict of its `make restore`
    check (CA-08). Today: the time only, as on the mockup Lanceur-admin."""
    backup = health.last_backup()
    taken = health.last_backup_at()
    if backup is None or taken is None:
        return CardValue("Aucune", "Aucune sauvegarde trouvée")
    moment = timezone.localtime(taken)
    value = f"{moment:%H:%M}" if moment.date() == timezone.localdate() else f"{moment:%d/%m/%Y}"
    return CardValue(value, RESTORE_DETAILS[health.restore_verified(backup)])


def active_accounts_card(user: User) -> CardValue:
    active = User.objects.filter(is_active=True)
    locked = active.filter(locked_until__gt=timezone.now()).count()
    if locked:
        detail = _plural(locked, "compte verrouillé", "comptes verrouillés")
    else:
        detail = "Aucun compte verrouillé"
    return CardValue(str(active.count()), detail)


# --- Billing (T-40) --------------------------------------------------------------------------

MONTHS = (
    "janvier",
    "février",
    "mars",
    "avril",
    "mai",
    "juin",
    "juillet",
    "août",
    "septembre",
    "octobre",
    "novembre",
    "décembre",
)


def to_invoice_card(user: User) -> CardValue:
    """Consultations finalized today without an invoice (mockup Lanceur-secretaire): the
    first one's patient and time. Names only, nothing clinical (D-11)."""
    pending = billing.consultations_to_invoice(timezone.localdate()).select_related("appointment")
    count = pending.count()
    first = pending.first()
    if not count or first is None:
        return CardValue("0", "Aucune consultation à facturer")
    moment = first.appointment.start if first.appointment else first.finalized_at
    patient = first.patient
    return CardValue(
        str(count),
        f"{patient.first_name} {patient.last_name} · consultation de "
        f"{timezone.localtime(moment):%H:%M}",
    )


def _previous_month_same_period(today: date) -> tuple[date, date]:
    first = today.replace(day=1)
    previous_end = first - timedelta(days=1)
    start = previous_end.replace(day=1)
    return start, min(previous_end, start + timedelta(days=today.day - 1))


def collected_month_card(user: User) -> CardValue:
    """KPI « Encaissements » (§5.9) since the 1st, against the same days of last month."""
    today = timezone.localdate()
    collected = billing.collected_between(today.replace(day=1), today)
    start, end = _previous_month_same_period(today)
    before = billing.collected_between(start, end)
    month = MONTHS[start.month - 1]
    if before <= 0:
        return CardValue(mad(collected), f"Aucun encaissement à la même date en {month}")
    change = round(100 * (collected - before) / before)
    sign = "+" if change >= 0 else "-"
    return CardValue(mad(collected), f"{sign}{abs(change)}{NBSP}% par rapport à {month}")


def unpaid_card(user: User) -> CardValue:
    """KPI « Impayés » (§5.9): remaining of the issued invoices not settled, today."""
    amount, count = billing.unpaid()
    return CardValue(mad(amount), _plural(count, "facture", "factures"))


CARDS: dict[str, Card] = {
    card.key: card
    for card in (
        Card("appointments_today", "agenda", "agenda.view", appointments_today_card),
        Card("waiting_room", "waiting-room", "waiting_room.manage", waiting_room_card),
        Card(
            "drafts_to_finalize", "consultations", "clinical_drafts.edit", drafts_to_finalize_card
        ),
        Card("to_invoice", "billing", "billing.manage", to_invoice_card),
        Card("collected_month", "dashboards", "dashboard.financial", collected_month_card),
        Card("unpaid", "billing", "billing.view", unpaid_card),
        Card("no_show_rate", "dashboards", "dashboard.financial", no_show_rate_card),
        Card("services", "dashboards", "dashboard.system_health", services_card),
        Card("last_backup", "dashboards", "dashboard.system_health", last_backup_card),
        Card("active_accounts", "users", "accounts.manage", active_accounts_card),
    )
}

# The 3 cards of each role, in display order (docs/ui-identity.md §4, cahier §9.3). An account
# with several roles sees those of its first one (`User.main_role`, D-69).
HOME_CARDS: dict[str, tuple[str, ...]] = {
    Role.MEDECIN: ("appointments_today", "waiting_room", "drafts_to_finalize"),
    Role.SECRETAIRE: ("appointments_today", "waiting_room", "to_invoice"),
    Role.RESPONSABLE: ("collected_month", "unpaid", "no_show_rate"),
    Role.ADMIN: ("services", "last_backup", "active_accounts"),
}

# D-04: doctor — patients arrived for them, drafts not finalised for more than 24 h;
# secretary — appointments to confirm for tomorrow.
NOTICES: tuple[Notice, ...] = (
    Notice(
        "arrived_patients",
        "waiting-room",
        frozenset({Role.MEDECIN}),
        "waiting_room.manage",
        arrived_patients_count,
    ),
    Notice(
        "stale_drafts",
        "consultations",
        frozenset({Role.MEDECIN}),
        "clinical_drafts.edit",
        stale_drafts_count,
    ),
    Notice(
        "appointments_to_confirm",
        "agenda",
        frozenset({Role.SECRETAIRE}),
        "appointments.manage",
        appointments_to_confirm_count,
    ),
)


def _allowed(user: User, action: str) -> bool:
    return permission_for(user, action) != Perm.NO


def home_cards(user: User) -> list[dict[str, Any]]:
    cards = []
    for key in HOME_CARDS[user.main_role]:
        card = CARDS[key]
        if not _allowed(user, card.action):
            continue
        result = card.compute(user)
        cards.append(
            {
                "key": card.key,
                "app": card.app,
                "value": result.value if result else None,
                "detail": result.detail if result else None,
            }
        )
    return cards


def notifications(user: User) -> dict[str, Any]:
    items = []
    for notice in NOTICES:
        if notice.roles.isdisjoint(user.roles) or not _allowed(user, notice.action):
            continue
        count = notice.count(user)
        if count:
            items.append({"key": notice.key, "app": notice.app, "count": count})
    return {"items": items, "total": sum(item["count"] for item in items)}


# --- Dashboards app (EF-52 → EF-56, T-42) ------------------------------------------------------


@dataclass(frozen=True)
class DashboardQuery:
    """Validated filters (`DashboardQuerySerializer`). `period` None: the dashboard's default."""

    period: str | None = None
    start: date | None = None
    end: date | None = None
    doctor: UUID | None = None  # read by the manager's dashboard only
    dashboard: str | None = None  # one of `DASHBOARD_ROLES`; None: the one of the main role


DOCTOR_UNKNOWN = "Ce médecin est introuvable."


def _period(query: DashboardQuery, default: str) -> Period:
    return kpis.resolve_period(
        query.period or default, timezone.localdate(), query.start, query.end
    )


def _chosen_doctor(query: DashboardQuery) -> User | None:
    """The doctor of the manager's filter (EF-54); 400 when the id is not a doctor's."""
    if query.doctor is None:
        return None
    doctor = User.objects.filter(pk=query.doctor, roles__contains=[Role.MEDECIN]).first()
    if doctor is None:
        raise ValidationError({"doctor": [DOCTOR_UNKNOWN]})
    return doctor


def _dashboard(
    kind: str,
    period: Period,
    doctor: User | None,
    items: list[Kpi],
    breakdowns: list[dict[str, Any]] | None = None,
    trend: list[kpis.TrendPoint] | None = None,
) -> dict[str, Any]:
    return {
        "dashboard": kind,
        "period": {
            "key": period.key,
            "label": kpis.PERIOD_LABELS[period.key],
            "start": period.start,
            "end": period.end,
        },
        "doctor": doctor,
        "kpis": items,
        "breakdowns": breakdowns or [],
        "trend": trend or [],
    }


SECRETARY_DEFINITIONS: dict[str, Definition] = {
    "appointments_today": Definition(
        "Rendez-vous du jour", "Rendez-vous d’aujourd’hui, hors « Annulé »", Unit.COUNT
    ),
    "waiting_room": Definition(
        "Salle d’attente", "Patients au statut « Arrivé » aujourd’hui", Unit.COUNT
    ),
    "collected_today": Definition(
        "Encaissements du jour", "Somme des paiements datés d’aujourd’hui", Unit.AMOUNT
    ),
    "unpaid": kpis.DEFINITIONS["unpaid"],
    "unpaid_invoices": Definition(
        "Factures impayées", "Factures émises non soldées, à la date du jour", Unit.COUNT
    ),
}


def secretary_dashboard(user: User, query: DashboardQuery) -> dict[str, Any]:
    """EF-52: today's appointments by status, the waiting room, today's payments, the unpaid
    invoices. Always today: the period filter does not apply."""
    period = kpis.resolve_period(PeriodKey.TODAY, timezone.localdate())
    by_status = {
        row["status"]: row["count"]
        for row in kpis.appointments(period).order_by().values("status").annotate(count=Count("pk"))
    }
    unpaid_amount, unpaid_count = kpis.unpaid()
    d = SECRETARY_DEFINITIONS
    items = [
        d["appointments_today"].kpi(
            "appointments_today",
            sum(
                count
                for status, count in by_status.items()
                if status != AppointmentStatus.CANCELLED
            ),
        ),
        d["waiting_room"].kpi("waiting_room", by_status.get(AppointmentStatus.ARRIVED, 0)),
        d["collected_today"].kpi("collected_today", kpis.collected(period)),
        d["unpaid"].kpi("unpaid", unpaid_amount),
        d["unpaid_invoices"].kpi("unpaid_invoices", unpaid_count),
    ]
    breakdown = {
        "key": "appointments_by_status",
        "label": "Rendez-vous du jour par statut",
        "items": [
            {"key": status.value, "label": status.label, "count": by_status.get(status.value, 0)}
            for status in AppointmentStatus
        ],
    }
    return _dashboard("secretary", period, None, items, [breakdown])


DOCTOR_DEFINITIONS: dict[str, Definition] = {
    "consultations_done": Definition(
        "Consultations réalisées", "Vos consultations finalisées dans la période", Unit.COUNT
    ),
    "patients_seen": Definition(
        "Patients vus",
        "Patients distincts de vos consultations finalisées dans la période",
        Unit.COUNT,
    ),
    "drafts_pending": Definition(
        "Brouillons non finalisés",
        "Vos consultations encore en brouillon, à la date du jour",
        Unit.COUNT,
    ),
}


def doctor_dashboard(user: User, query: DashboardQuery) -> dict[str, Any]:
    """EF-53: the doctor's own consultations over the period (today by default), the patients
    seen and the drafts not finalized. Always the caller's own activity: no doctor filter."""
    period = _period(query, PeriodKey.TODAY)
    finalized = kpis.finalized_consultations(period, user)
    d = DOCTOR_DEFINITIONS
    items = [
        d["consultations_done"].kpi("consultations_done", finalized.count()),
        d["patients_seen"].kpi(
            "patients_seen", finalized.order_by().values("patient").distinct().count()
        ),
        d["drafts_pending"].kpi("drafts_pending", _own_drafts(user).count()),
    ]
    return _dashboard("doctor", period, user, items)


def manager_dashboard(user: User, query: DashboardQuery) -> dict[str, Any]:
    """EF-54: the §5.9 indicators over the period (month by default), optionally for one
    doctor, and the monthly trend of the 12 months ending with the period."""
    if not _allowed(user, "dashboard.financial"):
        raise PermissionDenied()
    period = _period(query, PeriodKey.MONTH)
    doctor = _chosen_doctor(query)
    return _dashboard(
        "manager",
        period,
        doctor,
        kpis.manager_kpis(period, doctor),
        trend=kpis.monthly_trend(period.end, doctor),
    )


# Each role's activity dashboard (§3.2 « Tableau de bord de son activité »). The Admin has
# none: its dashboard is the system health (D-02), refused here by the matrix.
ACTIVITY_DASHBOARDS: dict[str, Callable[[User, DashboardQuery], dict[str, Any]]] = {
    Role.SECRETAIRE: secretary_dashboard,
    Role.MEDECIN: doctor_dashboard,
    Role.RESPONSABLE: manager_dashboard,
}


# The `dashboard` parameter: an account with several roles has one dashboard per role (D-69).
DASHBOARD_ROLES: dict[str, Role] = {
    "secretary": Role.SECRETAIRE,
    "doctor": Role.MEDECIN,
    "manager": Role.RESPONSABLE,
}


def activity_dashboard(user: User, query: DashboardQuery) -> dict[str, Any]:
    role = DASHBOARD_ROLES[query.dashboard] if query.dashboard else user.main_role
    build = ACTIVITY_DASHBOARDS.get(role)
    if build is None or not user.has_role(role):
        raise PermissionDenied()
    return build(user, query)


# --- CSV export (EF-54) ---------------------------------------------------------------------

CSV_HEADER = ("Indicateur", "Valeur", "Unité", "Formule", "Début", "Fin", "Médecin")
UNIT_LABELS = {Unit.COUNT: "", Unit.PERCENT: "%", Unit.AMOUNT: "MAD", Unit.MINUTES: "min"}
_FORMULA_TRIGGERS = ("=", "+", "-", "@", "\t", "\r")


def _cell(text: str) -> str:
    """Neutralize spreadsheet formulas in a text cell (CSV injection)."""
    return f"'{text}" if text.startswith(_FORMULA_TRIGGERS) else text


def _doctor_name(doctor: User | None) -> str:
    if doctor is None:
        return "Tous les médecins"
    return f"{doctor.first_name} {doctor.last_name}".strip() or doctor.email


def kpis_csv(user: User, query: DashboardQuery) -> tuple[bytes, Period]:
    """The manager's indicators as CSV for a spreadsheet (UTF-8 with BOM, « ; », decimal
    comma, dates JJ/MM/AAAA). Every export is audited (EF-57), without any figure. The view
    requires `dashboard.financial`."""
    period = _period(query, PeriodKey.MONTH)
    doctor = _chosen_doctor(query)
    buffer = io.StringIO()
    writer = csv.writer(buffer, delimiter=";", lineterminator="\r\n")
    writer.writerow(CSV_HEADER)
    for item in kpis.manager_kpis(period, doctor):
        writer.writerow(
            (
                _cell(item.label),
                "" if item.value is None else item.value.replace(".", ","),
                UNIT_LABELS[Unit(item.unit)],
                _cell(item.formula),
                f"{period.start:%d/%m/%Y}",
                f"{period.end:%d/%m/%Y}",
                _cell(_doctor_name(doctor)),
            )
        )
    log(
        user,
        AuditAction.DATA_EXPORT,
        None,
        AuditResult.SUCCESS,
        {
            "kind": "kpis",
            "period": period.key,
            "start": period.start.isoformat(),
            "end": period.end.isoformat(),
            "doctor": str(doctor.pk) if doctor else None,
        },
        resource_type="dashboard",
        resource_id="kpis",
    )
    return ("﻿" + buffer.getvalue()).encode("utf-8"), period


def system_health() -> dict[str, Any]:
    """EF-56 (action `dashboard.system_health`)."""
    return health.system_health()
