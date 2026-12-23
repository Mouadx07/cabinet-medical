"""Launcher "Aujourd’hui" cards (D-42, cahier §9.3) and systray notifications (D-04).

Role access to both endpoints (4 roles, 401, forced password change) is covered by the
generated matrix tests (common/tests/matrix_registry.py).
"""

import os
from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role
from accounts.tests.factories import UserFactory
from common.permissions_matrix import Perm, permission_for
from dashboards import health, services

pytestmark = pytest.mark.django_db

EXPECTED_CARDS = {
    Role.MEDECIN: ["appointments_today", "waiting_room", "drafts_to_finalize"],
    Role.SECRETAIRE: ["appointments_today", "waiting_room", "to_invoice"],
    Role.RESPONSABLE: ["collected_month", "unpaid", "no_show_rate"],
    Role.ADMIN: ["services", "last_backup", "active_accounts"],
}


def _get(user, url: str):
    client = APIClient()
    client.force_authenticate(user)
    return client.get(url)


def _cards(user) -> dict[str, dict]:
    response = _get(user, "/api/home")
    assert response.status_code == 200, response.content
    return {card["key"]: card for card in response.json()["cards"]}


@pytest.mark.parametrize("role", Role.values)
def test_d42_home_cards_are_the_three_of_each_role(role):
    response = _get(UserFactory.create(role=role), "/api/home")

    assert [card["key"] for card in response.json()["cards"]] == EXPECTED_CARDS[role]


@pytest.mark.parametrize("role", Role.values)
def test_d42_every_home_card_is_allowed_by_the_matrix_for_its_role(role):
    user = UserFactory.create(role=role)

    for key in services.HOME_CARDS[role]:
        assert permission_for(user, services.CARDS[key].action) != Perm.NO, key


def test_d42_card_is_left_out_when_the_matrix_refuses_its_data(monkeypatch):
    monkeypatch.setitem(services.HOME_CARDS, Role.SECRETAIRE, ("waiting_room", "services"))

    cards = _cards(UserFactory.create(role=Role.SECRETAIRE))

    assert list(cards) == ["waiting_room"]  # services needs dashboard.system_health


def test_d42_ef56_admin_services_card_reports_the_six_services():
    """API, database, cache, AI service, Ollama, mail (mockup Lanceur-admin « 6 / 6 »); the
    AI service and the mail server are stubbed « up » (backend/conftest.py)."""
    card = _cards(UserFactory.create(role=Role.ADMIN))["services"]

    assert card == {
        "key": "services",
        "app": "dashboards",
        "value": "6 / 6",
        "detail": "Tous opérationnels",
    }


def test_d42_ef56_admin_services_card_counts_a_service_down(monkeypatch):
    monkeypatch.setattr("dashboards.health.cache_ok", lambda: False)

    card = _cards(UserFactory.create(role=Role.ADMIN))["services"]

    assert (card["value"], card["detail"]) == ("5 / 6", "1 service indisponible")


def test_d42_ef56_admin_services_card_ai_down_makes_ollama_unknown(monkeypatch):
    monkeypatch.setitem(
        health.NETWORK_PROBES,
        "ai",
        lambda: (health.ServiceStatus.DOWN, health.ServiceStatus.UNKNOWN),
    )

    card = _cards(UserFactory.create(role=Role.ADMIN))["services"]

    assert (card["value"], card["detail"]) == ("4 / 6", "2 services indisponibles")


def test_d42_admin_accounts_card_counts_active_and_locked():
    admin = UserFactory.create(role=Role.ADMIN)
    UserFactory.create(role=Role.MEDECIN, locked_until=timezone.now() + timedelta(minutes=10))
    UserFactory.create(role=Role.MEDECIN, locked_until=timezone.now() - timedelta(minutes=1))
    UserFactory.create(role=Role.SECRETAIRE, is_active=False)

    card = _cards(admin)["active_accounts"]

    assert card == {
        "key": "active_accounts",
        "app": "users",
        "value": "3",
        "detail": "1 compte verrouillé",
    }


def test_d42_admin_accounts_card_without_locked_account():
    card = _cards(UserFactory.create(role=Role.ADMIN))["active_accounts"]

    assert (card["value"], card["detail"]) == ("1", "Aucun compte verrouillé")


def _backup(folder, moment, report: str | None = None):
    backup = folder / f"medicab-{moment:%Y%m%dT%H%M%SZ}.dump.gpg"
    backup.write_bytes(b"x")
    os.utime(backup, (moment.timestamp(), moment.timestamp()))
    if report is not None:
        (folder / f"{backup.name}.restore.md").write_text(
            f"# Rapport de restauration MediCAB (CA-08)\n| **Verdict** | **{report}** |\n",
            encoding="utf-8",
        )


def test_d42_ef56_admin_last_backup_card_today_with_verified_restore(tmp_path, settings):
    settings.BACKUP_DIR = str(tmp_path)
    moment = timezone.now().replace(microsecond=0) - timedelta(minutes=1)
    if timezone.localtime(moment).date() != timezone.localdate():  # just after midnight
        moment = timezone.now().replace(microsecond=0)
    _backup(tmp_path, moment - timedelta(days=3), "ÉCHEC")
    _backup(tmp_path, moment, "RÉUSSIE")

    card = _cards(UserFactory.create(role=Role.ADMIN))["last_backup"]

    assert card == {
        "key": "last_backup",
        "app": "dashboards",
        "value": f"{timezone.localtime(moment):%H:%M}",
        "detail": "Restauration vérifiée",
    }


@pytest.mark.parametrize(
    ("report", "detail"),
    [
        ("ÉCHEC", "Échec de la vérification de restauration"),
        (None, "Restauration non vérifiée"),
    ],
)
def test_d42_ef56_admin_last_backup_card_older_shows_date(tmp_path, settings, report, detail):
    settings.BACKUP_DIR = str(tmp_path)
    moment = timezone.now() - timedelta(days=2)
    _backup(tmp_path, moment, report)

    card = _cards(UserFactory.create(role=Role.ADMIN))["last_backup"]

    assert (card["value"], card["detail"]) == (f"{timezone.localtime(moment):%d/%m/%Y}", detail)


def test_d42_ef56_admin_last_backup_card_without_backup(tmp_path, settings):
    settings.BACKUP_DIR = str(tmp_path / "absent")

    card = _cards(UserFactory.create(role=Role.ADMIN))["last_backup"]

    assert (card["value"], card["detail"]) == ("Aucune", "Aucune sauvegarde trouvée")


def test_d42_card_without_source_has_null_value(monkeypatch):
    # A provider that has no data returns None: the card keeps a null value (launcher « — »).
    card = services.CARDS["waiting_room"]
    monkeypatch.setitem(
        services.CARDS,
        "waiting_room",
        services.Card(card.key, card.app, card.action, lambda user: None),
    )

    card_json = _cards(UserFactory.create(role=Role.MEDECIN))["waiting_room"]

    assert card_json == {
        "key": "waiting_room",
        "app": "waiting-room",
        "value": None,
        "detail": None,
    }


def _arrived(doctor, minutes_ago: int, slot: int = 0, status: str = "arrived"):
    """A patient « Arrivé » (or `status`) booked today in `slot` (20 min slots from the start
    of the local day, so one doctor's appointments never overlap, RG-08), arrived
    `minutes_ago` minutes ago."""
    from scheduling.services import day_bounds
    from scheduling.tests.factories import AppointmentFactory

    day_start, _ = day_bounds(timezone.localdate())
    return AppointmentFactory.create(
        doctor=doctor,
        start=day_start + timedelta(minutes=20 * slot),
        status=status,
        arrived_at=timezone.now() - timedelta(minutes=minutes_ago),
    )


def test_d42_ef31_waiting_room_card_doctor_counts_own_arrivals_and_longest_wait():
    """T-59 B-03: the card said « Disponible prochainement » since T-28 (mockup Lanceur:
    « 2 · Attente la plus longue : 18 min »)."""
    doctor = UserFactory.create(role=Role.MEDECIN)
    _arrived(doctor, 18)
    _arrived(doctor, 5, slot=1)
    _arrived(UserFactory.create(role=Role.MEDECIN), 40)  # another doctor's patient

    card = _cards(doctor)["waiting_room"]

    assert card == {
        "key": "waiting_room",
        "app": "waiting-room",
        "value": "2",
        "detail": "Attente la plus longue : 18 min",
    }


def test_d42_ef31_waiting_room_card_secretary_counts_every_arrival_in_hours():
    _arrived(UserFactory.create(role=Role.MEDECIN), 125)
    _arrived(UserFactory.create(role=Role.MEDECIN), 3)

    card = _cards(UserFactory.create(role=Role.SECRETAIRE))["waiting_room"]

    assert (card["value"], card["detail"]) == ("2", "Attente la plus longue : 2 h 05")


def test_d42_ef31_waiting_room_card_ignores_other_statuses_and_days():
    from scheduling.models import AppointmentStatus
    from scheduling.tests.factories import AppointmentFactory

    doctor = UserFactory.create(role=Role.MEDECIN)
    _arrived(doctor, 10, status=AppointmentStatus.CONFIRMED)
    _arrived(doctor, 10, slot=1, status=AppointmentStatus.IN_CONSULTATION)
    yesterday = timezone.now() - timedelta(days=1, hours=1)
    AppointmentFactory.create(
        doctor=doctor, start=yesterday, status=AppointmentStatus.ARRIVED, arrived_at=yesterday
    )

    card = _cards(doctor)["waiting_room"]

    assert (card["value"], card["detail"]) == ("0", "Aucun patient en attente")


def test_d04_doctor_is_notified_of_patients_arrived_for_them():
    """T-59 B-03: « patients arrivés pour vous » (D-04) was never computed after T-28."""
    doctor = UserFactory.create(role=Role.MEDECIN)
    _arrived(doctor, 7)
    _arrived(UserFactory.create(role=Role.MEDECIN), 7)

    body = _get(doctor, "/api/notifications").json()

    assert body == {
        "items": [{"key": "arrived_patients", "app": "waiting-room", "count": 1}],
        "total": 1,
    }


def _count(n):
    return lambda user: n


def test_d04_notifications_list_only_the_role_items(monkeypatch):
    monkeypatch.setattr(
        services,
        "NOTICES",
        tuple(
            services.Notice(n.key, n.app, n.roles, n.action, _count(2)) for n in services.NOTICES
        ),
    )

    doctor = _get(UserFactory.create(role=Role.MEDECIN), "/api/notifications").json()
    secretary = _get(UserFactory.create(role=Role.SECRETAIRE), "/api/notifications").json()
    manager = _get(UserFactory.create(role=Role.RESPONSABLE), "/api/notifications").json()

    assert doctor == {
        "items": [
            {"key": "arrived_patients", "app": "waiting-room", "count": 2},
            {"key": "stale_drafts", "app": "consultations", "count": 2},
        ],
        "total": 4,
    }
    assert secretary == {
        "items": [{"key": "appointments_to_confirm", "app": "agenda", "count": 2}],
        "total": 2,
    }
    assert manager == {"items": [], "total": 0}


def test_d04_notifications_omit_zero_and_unavailable_counts(monkeypatch):
    counts = {"arrived_patients": 3, "stale_drafts": 0}
    monkeypatch.setattr(
        services,
        "NOTICES",
        tuple(
            services.Notice(n.key, n.app, n.roles, n.action, _count(counts.get(n.key)))
            for n in services.NOTICES
        ),
    )

    body = _get(UserFactory.create(role=Role.MEDECIN), "/api/notifications").json()

    assert body == {
        "items": [{"key": "arrived_patients", "app": "waiting-room", "count": 3}],
        "total": 3,
    }


def test_d04_notifications_are_empty_until_their_sources_exist():
    for role in Role.values:
        body = _get(UserFactory.create(role=role), "/api/notifications").json()
        assert body == {"items": [], "total": 0}


# --- Several roles on one account (D-69) ------------------------------------------------------


@pytest.mark.parametrize("first", [Role.MEDECIN, Role.SECRETAIRE])
def test_d69_home_cards_are_those_of_the_first_role(first):
    user = UserFactory.create(roles=[Role.RESPONSABLE, first])

    body = _get(user, "/api/home").json()

    assert [card["key"] for card in body["cards"]] == EXPECTED_CARDS[first]


def test_d69_d04_notifications_of_a_doctor_who_is_also_responsable(monkeypatch):
    def three(_user):
        return 3

    notices = tuple(
        services.Notice(n.key, n.app, n.roles, n.action, three) for n in services.NOTICES
    )
    monkeypatch.setattr(services, "NOTICES", notices)
    user = UserFactory.create(roles=[Role.MEDECIN, Role.RESPONSABLE])

    body = _get(user, "/api/notifications").json()

    assert [item["key"] for item in body["items"]] == ["arrived_patients", "stale_drafts"]
