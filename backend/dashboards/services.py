"""Launcher "Aujourd’hui" cards (D-42, cahier §9.3) and systray notifications (D-04).

Both are computed on request, with no model of their own (D-04). Each card or notification
names the matrix action of the data it shows, and is only computed for a user that action
allows: the matrix stays the single place where roles are checked.

A provider returns `None` while the data it reads is not built yet. The card then has a
null value (the launcher shows "—"), and the notification is left out. Each later task
fills the provider of the data it builds:

- appointments_today, no_show_rate, appointments_to_confirm: scheduling (T-26, done)
- waiting_room, arrived_patients: waiting room (T-28)
- drafts_to_finalize, stale_drafts: consultations (T-30, done)
- to_invoice, collected_month, unpaid: billing (T-40, done)
- services (AI, Ollama, mail): system health (T-42); last_backup: backups (T-49)

Cards and notifications carry counts and amounts only, never clinical content.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

from django.db.models import Count, Q
from django.utils import timezone

from accounts.models import Role, User
from billing import services as billing
from common.permissions_matrix import Perm, permission_for
from common.views import cache_ok, database_ok
from consultations.models import Consultation, ConsultationStatus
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


def _not_built_yet(user: User) -> None:
    """The data this provider reads comes with a later task (see the module docstring)."""
    return None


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
    if user.role == Role.MEDECIN:
        today = today.filter(doctor=user)
    count = today.count()
    if not count:
        return CardValue("0", "Aucun rendez-vous aujourd’hui")
    if user.role != Role.MEDECIN:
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


# Dependencies the backend can check today; T-42 adds AI, Ollama and mail.
SERVICE_CHECKS: dict[str, Callable[[], bool]] = {
    "database": database_ok,
    "cache": cache_ok,
}


def services_card(user: User) -> CardValue:
    total = len(SERVICE_CHECKS)
    up = sum(1 for check in SERVICE_CHECKS.values() if check())
    if up == total:
        detail = "Tous opérationnels"
    else:
        detail = _plural(total - up, "service indisponible", "services indisponibles")
    return CardValue(f"{up} / {total}", detail)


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
        Card("waiting_room", "waiting-room", "waiting_room.manage", _not_built_yet),
        Card(
            "drafts_to_finalize", "consultations", "clinical_drafts.edit", drafts_to_finalize_card
        ),
        Card("to_invoice", "billing", "billing.manage", to_invoice_card),
        Card("collected_month", "dashboards", "dashboard.financial", collected_month_card),
        Card("unpaid", "billing", "billing.view", unpaid_card),
        Card("no_show_rate", "dashboards", "dashboard.financial", no_show_rate_card),
        Card("services", "dashboards", "dashboard.system_health", services_card),
        Card("last_backup", "dashboards", "dashboard.system_health", _not_built_yet),
        Card("active_accounts", "users", "accounts.manage", active_accounts_card),
    )
}

# The 3 cards of each role, in display order (docs/ui-identity.md §4, cahier §9.3).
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
        _not_built_yet,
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
    for key in HOME_CARDS.get(user.role, ()):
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
        if user.role not in notice.roles or not _allowed(user, notice.action):
            continue
        count = notice.count(user)
        if count:
            items.append({"key": notice.key, "app": notice.app, "count": count})
    return {"items": items, "total": sum(item["count"] for item in items)}
