"""Account administration API (EF-08 → EF-11, RG-02, RG-03, RG-04, D-14, D-39, D-40)."""

from datetime import timedelta

import pytest
from django.contrib.auth.hashers import check_password
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken

from accounts.models import PasswordHistory, Role, User
from accounts.tests.factories import UserFactory
from audit.models import AuditAction, AuditEvent
from audit.services import log_login_success

pytestmark = pytest.mark.django_db

TEMPORARY_PASSWORD = "Cabinet-Provisoire-2026"  # noqa: S105 - fictitious test credential


@pytest.fixture
def admin() -> User:
    return UserFactory.create(role=Role.ADMIN, first_name="Nadia", last_name="Admin")


@pytest.fixture
def client(admin: User) -> APIClient:
    api = APIClient()
    api.force_authenticate(admin)
    return api


def bearer(user: User) -> APIClient:
    """A client using a real access token, as the browser does (no force_authenticate)."""
    api = APIClient()
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {AccessToken.for_user(user)}")
    return api


def load_refresh(raw: str) -> RefreshToken:
    """Decode and verify a refresh token, as the T-09 refresh endpoint will (blacklist incl.)."""
    return RefreshToken(raw)  # type: ignore[arg-type]  # the stubs omit the str form


def new_account(**overrides: object) -> dict[str, object]:
    return {
        "email": "Salma.Bennani@Medicab.test",
        "first_name": "Salma",
        "last_name": "Bennani",
        "phone": "0612345678",
        "roles": [Role.SECRETAIRE],
        "password": TEMPORARY_PASSWORD,
        **overrides,
    }


# --- EF-08: creation ----------------------------------------------------------------------


def test_ef08_admin_creates_account_with_temporary_password_to_change(client: APIClient):
    response = client.post("/api/users", new_account(), format="json")

    assert response.status_code == 201, response.content
    body = response.json()
    assert body["email"] == "salma.bennani@medicab.test"
    assert body["roles"] == [Role.SECRETAIRE]
    assert body["must_change_password"] is True
    assert body["is_active"] is True
    assert body["status"] == "active"
    user = User.objects.get(pk=body["id"])
    assert user.check_password(TEMPORARY_PASSWORD)
    assert user.must_change_password is True


def test_ef08_d39_password_never_returned_nor_audited(client: APIClient):
    response = client.post("/api/users", new_account(), format="json")

    assert "password" not in response.json()
    assert TEMPORARY_PASSWORD not in response.content.decode()
    event = AuditEvent.objects.get(action=AuditAction.USER_CREATE)
    assert TEMPORARY_PASSWORD not in str(event.details)
    assert "password" not in event.details


def test_d34_ef08_temporary_password_enters_history(client: APIClient):
    response = client.post("/api/users", new_account(), format="json")

    history = PasswordHistory.recent_hashes(User.objects.get(pk=response.json()["id"]))
    assert len(history) == 1
    assert check_password(TEMPORARY_PASSWORD, history[0])


def test_ef08_duplicate_email_case_insensitive_is_rejected(client: APIClient):
    UserFactory.create(email="salma.bennani@medicab.test")

    response = client.post("/api/users", new_account(), format="json")

    assert response.status_code == 400
    assert response.json()["code"] == "validation_error"
    assert response.json()["fields"]["email"] == [
        "Un compte existe déjà avec cette adresse e-mail."
    ]


@pytest.mark.parametrize("password", ["Court-2026!", "password1234", "123456789012345"])
def test_rg03_ef08_short_or_common_temporary_password_is_rejected(client: APIClient, password: str):
    response = client.post("/api/users", new_account(password=password), format="json")

    assert response.status_code == 400
    assert "password" in response.json()["fields"]
    assert not User.objects.filter(email="salma.bennani@medicab.test").exists()


def test_ef08_missing_fields_and_unknown_role_are_rejected(client: APIClient):
    response = client.post(
        "/api/users", {"email": "pas-un-email", "roles": ["CHEF"]}, format="json"
    )

    assert response.status_code == 400
    assert {"email", "first_name", "last_name", "roles", "password"} <= set(
        response.json()["fields"]
    )


def test_rg06_invalid_phone_is_rejected(client: APIClient):
    response = client.post("/api/users", new_account(phone="12345"), format="json")

    assert response.status_code == 400
    assert "phone" in response.json()["fields"]


def test_ef08_creation_is_audited(client: APIClient, admin: User):
    response = client.post("/api/users", new_account(), format="json")

    event = AuditEvent.objects.get(action=AuditAction.USER_CREATE)
    assert event.actor == admin
    assert event.resource_id == response.json()["id"]
    assert event.details == {"roles": [Role.SECRETAIRE]}


# --- Update ------------------------------------------------------------------------------


def test_rg26_update_fields_versioned_and_audited(client: APIClient, admin: User):
    user = UserFactory.create(first_name="Salma")

    response = client.patch(
        f"/api/users/{user.pk}", {"first_name": "Selma", "version": 1}, format="json"
    )

    assert response.status_code == 200, response.content
    assert response.json()["first_name"] == "Selma"
    assert response.json()["version"] == 2
    event = AuditEvent.objects.get(action=AuditAction.USER_UPDATE)
    assert event.details == {"changes": [{"field": "first_name", "old": "Salma", "new": "Selma"}]}


def test_rg26_update_without_version_is_rejected(client: APIClient):
    user = UserFactory.create()

    response = client.patch(f"/api/users/{user.pk}", {"first_name": "Selma"}, format="json")

    assert response.status_code == 400
    assert "version" in response.json()["fields"]


def test_rg26_update_with_stale_version_returns_409(client: APIClient):
    user = UserFactory.create()
    client.patch(f"/api/users/{user.pk}", {"first_name": "A", "version": 1}, format="json")

    response = client.patch(
        f"/api/users/{user.pk}", {"first_name": "B", "version": 1}, format="json"
    )

    assert response.status_code == 409
    assert response.json()["code"] == "stale_version"


def test_ef08_update_to_an_email_already_used_is_rejected(client: APIClient):
    UserFactory.create(email="pris@medicab.test")
    user = UserFactory.create()

    response = client.patch(
        f"/api/users/{user.pk}", {"email": "PRIS@medicab.test", "version": 1}, format="json"
    )

    assert response.status_code == 400
    assert "email" in response.json()["fields"]


def test_ef10_patch_cannot_change_role_or_status(client: APIClient):
    user = UserFactory.create(role=Role.MEDECIN)

    client.patch(
        f"/api/users/{user.pk}",
        {"roles": [Role.ADMIN], "is_active": False, "version": 1},
        format="json",
    )

    user.refresh_from_db()
    assert user.roles == [Role.MEDECIN]
    assert user.is_active is True


# --- EF-09 / RG-02: deactivation ------------------------------------------------------------


def test_ef09_rg02_deactivated_user_access_token_rejected_immediately(client: APIClient):
    doctor = UserFactory.create(role=Role.ADMIN)
    session = bearer(doctor)
    assert session.get("/api/users").status_code == 200

    client.post(f"/api/users/{doctor.pk}/deactivate", {"version": 1}, format="json")

    response = session.get("/api/users")
    assert response.status_code == 401
    assert response.json()["code"] == "authentication_failed"


def test_ef09_rg02_deactivated_user_refresh_fails_immediately(client: APIClient):
    doctor = UserFactory.create(role=Role.MEDECIN)
    refresh = str(RefreshToken.for_user(doctor))
    load_refresh(refresh)  # valid before

    response = client.post(f"/api/users/{doctor.pk}/deactivate", {"version": 1}, format="json")

    assert response.status_code == 200, response.content
    assert response.json()["is_active"] is False
    assert response.json()["status"] == "inactive"
    with pytest.raises(TokenError):
        load_refresh(refresh)


def test_rg02_deactivation_keeps_account_and_history(client: APIClient):
    doctor = UserFactory.create(role=Role.MEDECIN)
    earlier = log_login_success(doctor)

    client.post(f"/api/users/{doctor.pk}/deactivate", {"version": 1}, format="json")

    assert User.objects.filter(pk=doctor.pk).exists()
    assert AuditEvent.objects.filter(pk=earlier.pk, actor=doctor).exists()
    event = AuditEvent.objects.get(action=AuditAction.USER_DEACTIVATE)
    assert event.resource_id == str(doctor.pk)
    assert event.details == {"changes": [{"field": "is_active", "old": True, "new": False}]}


def test_ef09_deactivation_with_stale_version_returns_409_and_changes_nothing(
    client: APIClient,
):
    doctor = UserFactory.create(role=Role.MEDECIN)
    refresh = str(RefreshToken.for_user(doctor))

    response = client.post(f"/api/users/{doctor.pk}/deactivate", {"version": 7}, format="json")

    assert response.status_code == 409
    doctor.refresh_from_db()
    assert doctor.is_active is True
    load_refresh(refresh)  # still valid: the revocation was rolled back with the update


def test_ef09_deactivating_an_inactive_account_returns_400(client: APIClient):
    doctor = UserFactory.create(role=Role.MEDECIN, is_active=False)

    response = client.post(f"/api/users/{doctor.pk}/deactivate", {"version": 1}, format="json")

    assert response.status_code == 400
    assert response.json() == {
        "code": "already_inactive",
        "message": "Ce compte est déjà désactivé.",
        "fields": {},
    }


def test_ef09_unknown_account_returns_404(client: APIClient):
    response = client.post(
        "/api/users/00000000-0000-0000-0000-000000000000/deactivate",
        {"version": 1},
        format="json",
    )

    assert response.status_code == 404


# --- RG-04 / D-14: self and last administrator ------------------------------------------------


def test_rg04_d14_admin_cannot_deactivate_self(client: APIClient, admin: User):
    UserFactory.create(role=Role.ADMIN)  # not the last admin: the self rule alone refuses

    response = client.post(f"/api/users/{admin.pk}/deactivate", {"version": 1}, format="json")

    assert response.status_code == 400
    assert response.json() == {
        "code": "own_account_forbidden",
        "message": (
            "Vous ne pouvez ni désactiver votre propre compte ni modifier vos propres rôles."
        ),
        "fields": {},
    }
    admin.refresh_from_db()
    assert admin.is_active is True


def test_d14_admin_cannot_change_own_role(client: APIClient, admin: User):
    UserFactory.create(role=Role.ADMIN)

    response = client.post(
        f"/api/users/{admin.pk}/roles", {"roles": [Role.MEDECIN], "version": 1}, format="json"
    )

    assert response.status_code == 400
    assert response.json()["code"] == "own_account_forbidden"
    admin.refresh_from_db()
    assert admin.roles == [Role.ADMIN]
    assert not AuditEvent.objects.filter(action=AuditAction.USER_ROLE_CHANGE).exists()


def test_d14_another_admin_can_be_deactivated_while_one_remains(client: APIClient):
    other_admin = UserFactory.create(role=Role.ADMIN)

    response = client.post(f"/api/users/{other_admin.pk}/deactivate", {"version": 1}, format="json")

    assert response.status_code == 200


# --- EF-10: role change -------------------------------------------------------------------


def test_ef10_role_change_applies_on_next_request(client: APIClient):
    secretary = UserFactory.create(role=Role.SECRETAIRE)
    session = bearer(secretary)  # the token is issued before the change and keeps working
    assert session.get("/api/users").status_code == 403

    client.post(
        f"/api/users/{secretary.pk}/roles", {"roles": [Role.ADMIN], "version": 1}, format="json"
    )

    assert session.get("/api/users").status_code == 200


def test_ef10_role_change_audited_with_old_and_new_role(client: APIClient, admin: User):
    doctor = UserFactory.create(role=Role.MEDECIN)

    response = client.post(
        f"/api/users/{doctor.pk}/roles", {"roles": [Role.RESPONSABLE], "version": 1}, format="json"
    )

    assert response.status_code == 200
    assert response.json()["roles"] == [Role.RESPONSABLE]
    event = AuditEvent.objects.get(action=AuditAction.USER_ROLE_CHANGE)
    assert event.actor == admin
    assert event.resource_id == str(doctor.pk)
    assert event.details == {
        "changes": [{"field": "roles", "old": [Role.MEDECIN], "new": [Role.RESPONSABLE]}]
    }


def test_ef10_unknown_role_is_rejected(client: APIClient):
    doctor = UserFactory.create(role=Role.MEDECIN)

    response = client.post(
        f"/api/users/{doctor.pk}/roles", {"roles": ["CHEF"], "version": 1}, format="json"
    )

    assert response.status_code == 400
    assert "roles" in response.json()["fields"]


# --- D-40: reactivation ----------------------------------------------------------------------


def test_d40_reactivation_restores_access_but_old_tokens_stay_revoked(client: APIClient):
    doctor = UserFactory.create(role=Role.MEDECIN)
    old_refresh = str(RefreshToken.for_user(doctor))
    client.post(f"/api/users/{doctor.pk}/deactivate", {"version": 1}, format="json")

    response = client.post(f"/api/users/{doctor.pk}/reactivate", {"version": 2}, format="json")

    assert response.status_code == 200, response.content
    assert response.json()["is_active"] is True
    with pytest.raises(TokenError):
        load_refresh(old_refresh)
    assert bearer(doctor).get("/api/audit/events").status_code == 403  # authenticated again


def test_d40_reactivation_is_audited(client: APIClient, admin: User):
    doctor = UserFactory.create(role=Role.MEDECIN, is_active=False)

    client.post(f"/api/users/{doctor.pk}/reactivate", {"version": 1}, format="json")

    event = AuditEvent.objects.get(action=AuditAction.USER_REACTIVATE)
    assert event.actor == admin
    assert event.details == {"changes": [{"field": "is_active", "old": False, "new": True}]}


def test_d40_reactivating_an_active_account_returns_400(client: APIClient):
    doctor = UserFactory.create(role=Role.MEDECIN)

    response = client.post(f"/api/users/{doctor.pk}/reactivate", {"version": 1}, format="json")

    assert response.status_code == 400
    assert response.json()["code"] == "already_active"


# --- Unlock --------------------------------------------------------------------------------


def test_rg01_unlock_resets_lockout_and_is_audited(client: APIClient):
    locked = UserFactory.create(
        failed_login_attempts=5, locked_until=timezone.now() + timedelta(minutes=10)
    )
    listed = client.get("/api/users", {"status": "locked"}).json()["results"]
    assert [row["id"] for row in listed] == [str(locked.pk)]

    response = client.post(f"/api/users/{locked.pk}/unlock", {"version": 1}, format="json")

    assert response.status_code == 200
    assert response.json()["status"] == "active"
    locked.refresh_from_db()
    assert locked.failed_login_attempts == 0
    assert locked.locked_until is None
    assert AuditEvent.objects.filter(action=AuditAction.USER_UNLOCK).count() == 1


def test_rg26_unlock_requires_version(client: APIClient):
    user = UserFactory.create()

    response = client.post(f"/api/users/{user.pk}/unlock", {}, format="json")

    assert response.status_code == 400
    assert "version" in response.json()["fields"]


# --- EF-11: list, search and filters ----------------------------------------------------------


def _ids(client: APIClient, **params: str) -> set[str]:
    response = client.get("/api/users", params)
    assert response.status_code == 200, response.content
    return {row["id"] for row in response.json()["results"]}


def test_ef11_search_by_name_or_email_accent_and_case_insensitive(client: APIClient):
    helene = UserFactory.create(first_name="Hélène", last_name="El Amrani", email="h@medicab.test")
    karim = UserFactory.create(first_name="Karim", last_name="Tazi", email="ktazi@medicab.test")

    assert _ids(client, search="HELENE") == {str(helene.pk)}
    assert _ids(client, search="amrani hel") == {str(helene.pk)}
    assert _ids(client, search="hélène el") == {str(helene.pk)}
    assert _ids(client, search="KTAZI@") == {str(karim.pk)}


def test_ef11_filter_by_role_and_status(client: APIClient, admin: User):
    doctor = UserFactory.create(role=Role.MEDECIN)
    inactive = UserFactory.create(role=Role.MEDECIN, is_active=False)
    locked = UserFactory.create(
        role=Role.SECRETAIRE, locked_until=timezone.now() + timedelta(minutes=5)
    )
    expired_lock = UserFactory.create(
        role=Role.SECRETAIRE, locked_until=timezone.now() - timedelta(minutes=1)
    )

    assert _ids(client, role=Role.MEDECIN) == {str(doctor.pk), str(inactive.pk)}
    assert _ids(client, status="inactive") == {str(inactive.pk)}
    assert _ids(client, status="locked") == {str(locked.pk)}
    assert _ids(client, status="active") == {str(admin.pk), str(doctor.pk), str(expired_lock.pk)}
    assert _ids(client, role=Role.MEDECIN, status="active") == {str(doctor.pk)}


def test_ef11_invalid_filter_value_is_rejected(client: APIClient):
    response = client.get("/api/users", {"status": "supprimé"})

    assert response.status_code == 400


def test_ef11_list_is_paginated_by_25_and_hides_secrets(client: APIClient):
    UserFactory.create_batch(30)

    body = client.get("/api/users").json()

    assert body["count"] == 31
    assert len(body["results"]) == 25
    row = body["results"][0]
    assert not {"password", "failed_login_attempts"} & set(row)


def test_ef11_retrieve_one_account(client: APIClient):
    doctor = UserFactory.create(first_name="Karim", last_name="Tazi")

    response = client.get(f"/api/users/{doctor.pk}")

    assert response.status_code == 200
    assert response.json()["full_name"] == "Karim Tazi"


def test_rg27_put_and_delete_are_not_available(client: APIClient):
    doctor = UserFactory.create()

    # Unrouted methods are refused (403 by the deny-by-default matrix check, before DRF's 405).
    assert client.delete(f"/api/users/{doctor.pk}").status_code in (403, 405)  # RG-27
    assert client.put(f"/api/users/{doctor.pk}", {}, format="json").status_code in (403, 405)
    assert User.objects.filter(pk=doctor.pk, is_active=True).exists()
