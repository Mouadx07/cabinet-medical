"""Launcher "Aujourd’hui" cards (D-42, cahier §9.3) and systray notifications (D-04).

Both are computed on request, with no model of their own (D-04). Each card or notification
names the matrix action of the data it shows, and is only computed for a user that action
allows: the matrix stays the single place where roles are checked.

A provider returns `None` while the data it reads is not built yet. The card then has a
null value (the launcher shows "—"), and the notification is left out. Each later task
fills the provider of the data it builds:

- appointments_today, no_show_rate, appointments_to_confirm: scheduling (T-26)
- waiting_room, arrived_patients: waiting room (T-28)
- drafts_to_finalize, stale_drafts: consultations (T-30)
- to_invoice, collected_month, unpaid: billing (T-40)
- services (AI, Ollama, mail): system health (T-42); last_backup: backups (T-49)

Cards and notifications carry counts and amounts only, never clinical content.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from django.utils import timezone

from accounts.models import Role, User
from common.permissions_matrix import Perm, permission_for
from common.views import cache_ok, database_ok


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


CARDS: dict[str, Card] = {
    card.key: card
    for card in (
        Card("appointments_today", "agenda", "agenda.view", _not_built_yet),
        Card("waiting_room", "waiting-room", "waiting_room.manage", _not_built_yet),
        Card("drafts_to_finalize", "consultations", "clinical_drafts.edit", _not_built_yet),
        Card("to_invoice", "billing", "billing.manage", _not_built_yet),
        Card("collected_month", "dashboards", "dashboard.financial", _not_built_yet),
        Card("unpaid", "billing", "billing.view", _not_built_yet),
        Card("no_show_rate", "dashboards", "dashboard.financial", _not_built_yet),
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
        _not_built_yet,
    ),
    Notice(
        "appointments_to_confirm",
        "agenda",
        frozenset({Role.SECRETAIRE}),
        "appointments.manage",
        _not_built_yet,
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
