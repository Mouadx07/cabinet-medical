"""Login, generic refusal, lockout and throttle (EF-01, EF-02, EF-03, EF-07, RG-01, ENF-05,
D-16, D-21, D-22, D-44, D-45)."""

from datetime import timedelta

import pytest
from django.core import mail
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.auth_helpers import GENERIC_401, login
from accounts.tests.factories import UserFactory
from audit.models import AuditAction, AuditEvent
from audit.services import email_sha256

pytestmark = pytest.mark.django_db

WRONG = "Mauvais-Mot-De-Passe-2026"


@pytest.fixture
def client() -> APIClient:
    return APIClient()


@pytest.fixture
def doctor() -> User:
    return UserFactory.create(email="dr.alaoui@medicab.test", role=Role.MEDECIN)


def _fail(client: APIClient, email: str, times: int) -> None:
    for _ in range(times):
        assert login(client, email, WRONG).status_code == 401


# --- EF-01 ------------------------------------------------------------------------------------


def test_ef01_valid_login_returns_access_token_and_user(client: APIClient, doctor: User):
    response = login(client, "DR.Alaoui@medicab.test")

    assert response.status_code == 200, response.content
    body = response.json()
    assert body["access"]
    assert body["user"] == {
        "id": str(doctor.pk),
        "email": "dr.alaoui@medicab.test",
        "first_name": doctor.first_name,
        "last_name": doctor.last_name,
        "full_name": doctor.get_full_name(),
        "roles": [Role.MEDECIN],
        "must_change_password": False,
        "theme": "light",  # EF-72: until the user chooses
    }
    assert set(body) == {"access", "access_expires_at", "session_expires_at", "user"}


def test_ef01_access_token_opens_the_api(client: APIClient, doctor: User):
    access = login(client, doctor.email).json()["access"]

    me = APIClient().get("/api/auth/me", HTTP_AUTHORIZATION=f"Bearer {access}")

    assert me.status_code == 200
    assert me.json()["id"] == str(doctor.pk)


def test_ef01_login_is_audited_and_stores_last_login(client: APIClient, doctor: User):
    login(client, doctor.email)

    event = AuditEvent.objects.get(action=AuditAction.LOGIN_SUCCESS)
    assert event.actor == doctor
    doctor.refresh_from_db()
    assert doctor.last_login is not None


def test_ef01_missing_fields_return_validation_error(client: APIClient):
    response = client.post("/api/auth/login", {}, format="json")

    assert response.status_code == 400
    assert {"email", "password"} <= set(response.json()["fields"])


# --- EF-02 / D-16 / D-21: one generic refusal ---------------------------------------------------


def test_ef02_unknown_wrong_locked_inactive_return_identical_responses(client: APIClient):
    UserFactory.create(email="actif@medicab.test")
    UserFactory.create(
        email="verrou@medicab.test", locked_until=timezone.now() + timedelta(minutes=10)
    )
    UserFactory.create(email="inactif@medicab.test", is_active=False)

    responses = [
        login(client, "inconnu@medicab.test"),
        login(client, "actif@medicab.test", WRONG),
        login(client, "verrou@medicab.test"),  # right password, locked
        login(client, "inactif@medicab.test"),  # right password, deactivated
    ]

    assert {response.status_code for response in responses} == {401}
    assert all(response.json() == GENERIC_401 for response in responses)
    assert all("medicab_refresh" not in response.cookies for response in responses)


def test_d21_unknown_email_audit_has_sha256_no_raw_email_null_actor(client: APIClient):
    login(client, "Inconnu@Medicab.test", WRONG)

    event = AuditEvent.objects.get(action=AuditAction.LOGIN_FAILURE)
    assert event.actor is None
    assert event.details == {
        "reason": "unknown_email",
        "email_sha256": email_sha256("inconnu@medicab.test"),
    }
    assert "inconnu" not in str(event.details)


def test_ef02_wrong_password_is_audited_once_with_actor(client: APIClient, doctor: User):
    login(client, doctor.email, WRONG)

    events = AuditEvent.objects.filter(action=AuditAction.LOGIN_FAILURE)
    assert events.count() == 1
    assert events.get().actor == doctor


def test_ef02_d16_unknown_email_sends_no_mail(client: APIClient):
    _fail(client, "inconnu@medicab.test", 6)

    assert mail.outbox == []


# --- EF-03 / RG-01 / D-44: lockout --------------------------------------------------------------


def test_ef03_rg01_fifth_failure_locks_the_account_15_min_and_is_audited(
    client: APIClient, doctor: User
):
    _fail(client, doctor.email, 4)
    doctor.refresh_from_db()
    assert doctor.locked_until is None
    assert doctor.failed_login_attempts == 4

    _fail(client, doctor.email, 1)

    doctor.refresh_from_db()
    assert doctor.is_locked
    assert doctor.locked_until is not None
    remaining = doctor.locked_until - timezone.now()
    assert timedelta(minutes=14) < remaining <= timedelta(minutes=15)
    event = AuditEvent.objects.get(action=AuditAction.ACCOUNT_LOCKED)
    assert event.resource_id == str(doctor.pk)
    assert event.details["failed_attempts"] == 5


def test_ef02_d16_locked_owner_receives_one_email(client: APIClient, doctor: User):
    _fail(client, doctor.email, 5)
    _fail(client, doctor.email, 2)  # further attempts while locked send nothing more

    assert len(mail.outbox) == 1
    assert mail.outbox[0].to == [doctor.email]
    assert "verrouillé" in mail.outbox[0].subject
    assert "15 minutes" in mail.outbox[0].body


def test_rg01_locked_account_rejected_even_with_correct_password(client: APIClient, doctor: User):
    _fail(client, doctor.email, 5)

    response = login(client, doctor.email)

    assert response.status_code == 401
    assert response.json() == GENERIC_401
    failure = AuditEvent.objects.filter(action=AuditAction.LOGIN_FAILURE).first()
    assert failure is not None and failure.details == {"reason": "locked"}


def test_rg01_attempt_on_locked_account_does_not_extend_lock(client: APIClient, doctor: User):
    _fail(client, doctor.email, 5)
    doctor.refresh_from_db()
    locked_until = doctor.locked_until

    _fail(client, doctor.email, 3)
    login(client, doctor.email)

    doctor.refresh_from_db()
    assert doctor.locked_until == locked_until


def test_rg01_login_succeeds_after_lock_expired_and_counters_reset(client: APIClient, doctor: User):
    User.objects.filter(pk=doctor.pk).update(
        locked_until=timezone.now() - timedelta(seconds=1),
        failed_login_attempts=3,
        failed_login_first_at=timezone.now() - timedelta(minutes=5),
    )

    assert login(client, doctor.email).status_code == 200

    doctor.refresh_from_db()
    assert (doctor.locked_until, doctor.failed_login_attempts, doctor.failed_login_first_at) == (
        None,
        0,
        None,
    )


def test_d44_streak_older_than_15_min_restarts(client: APIClient, doctor: User):
    User.objects.filter(pk=doctor.pk).update(
        failed_login_attempts=4, failed_login_first_at=timezone.now() - timedelta(minutes=16)
    )

    _fail(client, doctor.email, 1)

    doctor.refresh_from_db()
    assert doctor.locked_until is None
    assert doctor.failed_login_attempts == 1


def test_rg01_successful_login_resets_the_streak(client: APIClient, doctor: User):
    _fail(client, doctor.email, 4)
    login(client, doctor.email)
    _fail(client, doctor.email, 4)

    doctor.refresh_from_db()
    assert doctor.locked_until is None
    assert doctor.failed_login_attempts == 4


def test_rg01_inactive_account_failures_are_not_counted(client: APIClient):
    inactive = UserFactory.create(is_active=False)

    _fail(client, inactive.email, 6)

    inactive.refresh_from_db()
    assert inactive.locked_until is None
    assert inactive.failed_login_attempts == 0


def test_d45_login_bookkeeping_does_not_bump_version(client: APIClient, doctor: User):
    _fail(client, doctor.email, 5)
    User.objects.filter(pk=doctor.pk).update(locked_until=None)
    login(client, doctor.email)

    doctor.refresh_from_db()
    assert doctor.version == 1


# --- ENF-05 / D-22: throttle --------------------------------------------------------------------


@override_settings(LOGIN_THROTTLE_RATE="3/min")
def test_enf05_throttle_returns_429_after_the_rate(client: APIClient):
    for _ in range(3):
        assert login(client, "inconnu@medicab.test", WRONG).status_code == 401

    response = login(client, "inconnu@medicab.test", WRONG)

    assert response.status_code == 429
    assert response.json() == {
        "code": "throttled",
        "message": "Trop de requêtes. Réessayez dans quelques instants.",
        "fields": {},
    }
    assert int(response["Retry-After"]) > 0


@override_settings(LOGIN_THROTTLE_RATE="3/min", TRUSTED_PROXIES=["127.0.0.1"])
def test_d22_throttle_counts_per_real_ip_behind_nginx(client: APIClient):
    for _ in range(3):
        login(client, "inconnu@medicab.test", WRONG, HTTP_X_REAL_IP="203.0.113.7")

    blocked = login(client, "inconnu@medicab.test", WRONG, HTTP_X_REAL_IP="203.0.113.7")
    other_ip = login(client, "inconnu@medicab.test", WRONG, HTTP_X_REAL_IP="203.0.113.8")

    assert blocked.status_code == 429
    assert other_ip.status_code == 401


@override_settings(LOGIN_THROTTLE_RATE="3/min", TRUSTED_PROXIES=["10.9.9.9"])
def test_d22_spoofed_real_ip_from_untrusted_peer_is_ignored(client: APIClient):
    for index in range(3):
        login(client, "inconnu@medicab.test", WRONG, HTTP_X_REAL_IP=f"203.0.113.{index}")

    response = login(client, "inconnu@medicab.test", WRONG, HTTP_X_REAL_IP="203.0.113.99")

    assert response.status_code == 429


# --- EF-07: protected API without a valid session -----------------------------------------------


@pytest.mark.parametrize("path", ["/api/auth/me", "/api/users", "/api/audit/events"])
def test_ef07_protected_api_without_token_returns_401(client: APIClient, path: str):
    response = client.get(path)

    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"


def test_ef07_invalid_token_returns_401(client: APIClient):
    response = client.get("/api/auth/me", HTTP_AUTHORIZATION="Bearer pas.un.jeton")

    assert response.status_code == 401
    assert response.json()["fields"] == {}
