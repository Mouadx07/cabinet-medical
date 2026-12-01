"""Forced change, change and reset of the password (EF-06, RG-03, D-19, D-34, D-45)."""

import re
from datetime import datetime, timedelta
from typing import Any

import pytest
from django.contrib.auth.hashers import check_password
from django.core import mail
from rest_framework.test import APIClient

from accounts import auth_services
from accounts.models import PasswordHistory, Role, User
from accounts.tests.auth_helpers import login, logout
from accounts.tests.factories import TEST_PASSWORD, UserFactory

pytestmark = pytest.mark.django_db

NEW_PASSWORD = "Nouveau-Secret-Cabinet-2026"  # noqa: S105 - fictitious test credential
FORCED = {
    "code": "password_change_required",
    "message": "Vous devez changer votre mot de passe avant de continuer.",
    "fields": {},
}


def _client_for(user: User) -> APIClient:
    api = APIClient()
    access = login(api, user.email).json()["access"]
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
    return api


@pytest.fixture
def forced_admin() -> User:
    return UserFactory.create(role=Role.ADMIN, must_change_password=True)


# --- D-19: forced password change -----------------------------------------------------------


def test_d19_must_change_user_gets_403_password_change_required(forced_admin: User):
    api = _client_for(forced_admin)

    response = api.get("/api/users")

    assert response.status_code == 403
    assert response.json() == FORCED


def test_d19_login_tells_the_frontend_a_change_is_required(forced_admin: User):
    body = login(APIClient(), forced_admin.email).json()

    assert body["user"]["must_change_password"] is True


def test_d19_me_and_logout_stay_allowed(forced_admin: User):
    api = _client_for(forced_admin)

    assert api.get("/api/auth/me").status_code == 200
    assert logout(api).status_code == 204


def test_d19_change_password_lifts_the_restriction(forced_admin: User):
    api = _client_for(forced_admin)

    response = api.post(
        "/api/auth/change-password",
        {"current_password": TEST_PASSWORD, "new_password": NEW_PASSWORD},
        format="json",
    )

    assert response.status_code == 204, response.content
    assert api.get("/api/users").status_code == 200
    forced_admin.refresh_from_db()
    assert forced_admin.must_change_password is False
    assert forced_admin.check_password(NEW_PASSWORD)


# --- Change password (RG-03, D-34, D-45) -------------------------------------------------------


def test_rg03_change_password_with_wrong_current_is_rejected():
    user = UserFactory.create()
    api = _client_for(user)

    response = api.post(
        "/api/auth/change-password",
        {"current_password": "Pas-Le-Bon-2026", "new_password": NEW_PASSWORD},
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["fields"] == {
        "current_password": ["Le mot de passe actuel est incorrect."]
    }


@pytest.mark.parametrize("new_password", [TEST_PASSWORD, "court", "password1234"])
def test_rg03_change_password_rejects_reused_short_or_common(new_password: str):
    user = UserFactory.create()
    user.set_password(TEST_PASSWORD)
    user.save()  # the factory sets the password without history
    api = _client_for(user)

    response = api.post(
        "/api/auth/change-password",
        {"current_password": TEST_PASSWORD, "new_password": new_password},
        format="json",
    )

    assert response.status_code == 400
    assert "new_password" in response.json()["fields"]


def test_d45_change_password_bumps_version_and_records_history():
    user = UserFactory.create()
    api = _client_for(user)

    api.post(
        "/api/auth/change-password",
        {"current_password": TEST_PASSWORD, "new_password": NEW_PASSWORD},
        format="json",
    )

    user.refresh_from_db()
    assert user.version == 2
    assert check_password(NEW_PASSWORD, PasswordHistory.recent_hashes(user)[0])


def test_ef07_change_password_requires_authentication():
    response = APIClient().post("/api/auth/change-password", {}, format="json")

    assert response.status_code == 401


# --- EF-06: password reset -------------------------------------------------------------------


def _request_reset(email: str) -> int:
    return APIClient().post("/api/auth/password-reset", {"email": email}, format="json").status_code


def _link_params() -> dict[str, str]:
    match = re.search(r"\?uid=([\w-]+)&token=([\w-]+)", str(mail.outbox[-1].body))
    assert match is not None
    return {"uid": match.group(1), "token": match.group(2)}


def _confirm(params: dict[str, str], password: str = NEW_PASSWORD) -> Any:
    return APIClient().post(
        "/api/auth/password-reset/confirm", {**params, "new_password": password}, format="json"
    )


def test_ef06_reset_sends_a_link_to_the_app():
    user = UserFactory.create(email="salma@medicab.test")

    assert _request_reset("SALMA@medicab.test") == 202

    assert len(mail.outbox) == 1
    assert mail.outbox[0].to == ["salma@medicab.test"]
    assert "https://localhost/reinitialiser-mot-de-passe?uid=" in mail.outbox[0].body
    assert "30 minutes" in mail.outbox[0].body
    assert str(user.pk) not in mail.outbox[0].body  # the uid is encoded


def test_ef06_unknown_email_gets_the_same_202_and_no_mail():
    assert _request_reset("inconnu@medicab.test") == 202
    assert mail.outbox == []


def test_ef06_inactive_user_gets_no_reset_email():
    UserFactory.create(email="parti@medicab.test", is_active=False)

    assert _request_reset("parti@medicab.test") == 202
    assert mail.outbox == []


def test_ef06_confirm_sets_the_new_password_and_lifts_forced_change():
    user = UserFactory.create(must_change_password=True)
    _request_reset(user.email)

    response = _confirm(_link_params())

    assert response.status_code == 204, response.content
    user.refresh_from_db()
    assert user.check_password(NEW_PASSWORD)
    assert user.must_change_password is False
    assert login(APIClient(), user.email, NEW_PASSWORD).status_code == 200


def test_ef06_reset_token_reuse_is_rejected():
    user = UserFactory.create()
    _request_reset(user.email)
    params = _link_params()
    _confirm(params)

    response = _confirm(params, "Encore-Un-Autre-Secret-2026")

    assert response.status_code == 400
    assert response.json() == {
        "code": "invalid_reset_token",
        "message": "Ce lien de réinitialisation n’est plus valide. Demandez-en un nouveau.",
        "fields": {},
    }


def test_ef06_expired_reset_token_is_rejected(monkeypatch: pytest.MonkeyPatch):
    user = UserFactory.create()
    _request_reset(user.email)
    params = _link_params()
    later = datetime.now() + timedelta(minutes=31)
    monkeypatch.setattr(auth_services.reset_tokens, "_now", lambda: later)

    response = _confirm(params)

    assert response.status_code == 400
    assert response.json()["code"] == "invalid_reset_token"


def test_ef06_reset_token_still_valid_at_29_minutes(monkeypatch: pytest.MonkeyPatch):
    user = UserFactory.create()
    _request_reset(user.email)
    params = _link_params()
    later = datetime.now() + timedelta(minutes=29)
    monkeypatch.setattr(auth_services.reset_tokens, "_now", lambda: later)

    assert _confirm(params).status_code == 204


def test_ef06_reset_token_of_inactive_user_is_rejected():
    user = UserFactory.create()
    _request_reset(user.email)
    params = _link_params()
    User.objects.filter(pk=user.pk).update(is_active=False)

    assert _confirm(params).status_code == 400


@pytest.mark.parametrize("uid", ["", "pas-base64", "AAAA"])
def test_ef06_malformed_uid_is_rejected(uid: str):
    response = _confirm({"uid": uid or "x", "token": "abc-def"})

    assert response.status_code == 400
    assert response.json()["code"] == "invalid_reset_token"


def test_rg03_reset_with_weak_password_is_rejected_and_token_kept():
    user = UserFactory.create()
    _request_reset(user.email)
    params = _link_params()

    weak = _confirm(params, "court")

    assert weak.status_code == 400
    assert "new_password" in weak.json()["fields"]
    assert _confirm(params).status_code == 204
