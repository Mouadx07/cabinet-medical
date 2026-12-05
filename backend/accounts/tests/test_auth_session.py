"""Refresh cookie, rotation, CSRF and logout (EF-04, EF-05, ENF-04, RG-02, D-17, D-20)."""

import time
import uuid
from datetime import timedelta
from typing import Any

import pytest
from django.core.cache import cache
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.token_blacklist.models import OutstandingToken

from accounts import auth_services
from accounts.models import Role, User
from accounts.tests.auth_helpers import (
    CSRF_HEADERS,
    login,
    logout,
    refresh,
    refresh_cookie,
    use_cookie,
)
from accounts.tests.factories import UserFactory

pytestmark = pytest.mark.django_db

COOKIE = "medicab_refresh"


@pytest.fixture
def doctor() -> User:
    return UserFactory.create(role=Role.MEDECIN)


@pytest.fixture
def client(doctor: User) -> APIClient:
    api = APIClient()
    assert login(api, doctor.email).status_code == 200
    return api


# --- ENF-04: the refresh cookie -----------------------------------------------------------------


def test_enf04_refresh_cookie_flags():
    user = UserFactory.create()
    response = login(APIClient(), user.email)

    cookie = response.cookies[COOKIE]
    assert cookie["httponly"] is True
    assert cookie["secure"] is True
    assert cookie["samesite"] == "Strict"
    assert cookie["path"] == "/api/auth"
    assert 0 < int(cookie["max-age"]) <= 30 * 60  # D-17: sliding 30 min


def test_enf04_refresh_token_never_in_response_body(client: APIClient):
    login_cookie = refresh_cookie(client)
    rotated = refresh(client)

    assert rotated.status_code == 200
    assert login_cookie not in rotated.content.decode()
    assert refresh_cookie(client) not in rotated.content.decode()
    assert "refresh" not in rotated.json()


def test_d17_refresh_token_is_recorded_for_revocation(doctor: User, client: APIClient):
    assert OutstandingToken.objects.filter(user=doctor).count() == 1


# --- EF-04 / D-17: rotation, grace, 12 h cap ----------------------------------------------------


def test_ef04_refresh_rotates_and_returns_a_new_access_token(client: APIClient):
    before = refresh_cookie(client)

    response = refresh(client)

    assert response.status_code == 200, response.content
    assert response.json()["access"]
    assert refresh_cookie(client) != before


def test_ef04_refresh_keeps_the_session_end(client: APIClient):
    first = refresh(client).json()["session_expires_at"]
    second = refresh(client).json()["session_expires_at"]

    assert first == second


def test_d17_rotated_token_still_accepted_within_10_seconds(client: APIClient):
    old = refresh_cookie(client)
    refresh(client)

    use_cookie(client, old)
    replay = refresh(client)

    assert replay.status_code == 200
    jti = auth_services._SessionRefreshToken(old)["jti"]  # type: ignore[arg-type]
    key = cache.make_and_validate_key(f"auth:rotated:{jti}")
    remaining = cache._expire_info[key] - time.time()  # type: ignore[attr-defined]
    assert 0 < remaining <= 10


def test_d17_rotated_token_rejected_after_the_grace(client: APIClient):
    old = refresh_cookie(client)
    refresh(client)
    jti = auth_services._SessionRefreshToken(old)["jti"]  # type: ignore[arg-type]
    cache.delete(f"auth:rotated:{jti}")  # the 10 s have passed

    use_cookie(client, old)
    response = refresh(client)

    assert response.status_code == 401
    assert response.json()["code"] == "session_expired"


def test_d17_session_never_outlives_12_hours(doctor: User):
    start = (timezone.now() - timedelta(hours=11, minutes=59)).replace(microsecond=0)
    session = auth_services._issue(doctor, uuid.uuid4().hex, start)

    assert session.session_expires_at == start + timedelta(hours=12)
    assert session.refresh_expires_at <= start + timedelta(hours=12)
    assert auth_services.cookie_max_age(session) <= 60


def test_d17_refresh_after_the_12_hour_cap_is_rejected(doctor: User):
    start = timezone.now() - timedelta(hours=12, seconds=1)
    session = auth_services._issue(doctor, uuid.uuid4().hex, start)
    api = APIClient()
    use_cookie(api, session.refresh)

    response = refresh(api)

    assert response.status_code == 401


def test_ef04_refresh_without_cookie_returns_401():
    response = refresh(APIClient())

    assert response.status_code == 401
    assert response.json() == {
        "code": "session_expired",
        "message": "Votre session a expiré. Reconnectez-vous.",
        "fields": {},
    }


def test_ef04_tampered_cookie_returns_401(client: APIClient):
    use_cookie(client, refresh_cookie(client)[:-3] + "abc")

    assert refresh(client).status_code == 401


def test_rg02_deactivated_user_refresh_returns_401(doctor: User, client: APIClient):
    admin = UserFactory.create(role=Role.ADMIN)
    staff = APIClient()
    staff.force_authenticate(admin)
    staff.post(f"/api/users/{doctor.pk}/deactivate", {"version": 1}, format="json")

    assert refresh(client).status_code == 401


# --- ENF-04 / D-20: CSRF on cookie endpoints ----------------------------------------------------


@pytest.mark.parametrize("path", ["/api/auth/refresh", "/api/auth/logout"])
@pytest.mark.parametrize(
    "headers",
    [
        {"HTTP_ORIGIN": "https://localhost"},  # no X-Requested-With
        {"HTTP_X_REQUESTED_WITH": "MediCAB"},  # no Origin
        {"HTTP_X_REQUESTED_WITH": "MediCAB", "HTTP_ORIGIN": "https://evil.example"},
        {"HTTP_X_REQUESTED_WITH": "XMLHttpRequest", "HTTP_ORIGIN": "https://localhost"},
    ],
    ids=["no-header", "no-origin", "foreign-origin", "wrong-header"],
)
def test_enf04_d20_cookie_endpoint_without_header_or_with_foreign_origin_is_403(
    client: APIClient, path: str, headers: dict[str, Any]
):
    before = refresh_cookie(client)

    response = client.post(path, **headers)

    assert response.status_code == 403
    assert response.json() == {
        "code": "csrf_failed",
        "message": "Requête refusée : elle ne provient pas de l’application MediCAB.",
        "fields": {},
    }
    use_cookie(client, before)
    assert refresh(client).status_code == 200  # nothing was revoked


def test_d20_app_origin_comes_from_settings(client: APIClient, settings: object):
    settings.APP_ORIGIN = "https://medicab.example"  # type: ignore[attr-defined]

    assert refresh(client).status_code == 403
    assert refresh(client, HTTP_ORIGIN="https://medicab.example").status_code == 200


# --- EF-05: logout ---------------------------------------------------------------------------


def test_ef05_logout_revokes_the_refresh_token_and_clears_the_cookie(client: APIClient):
    token = refresh_cookie(client)

    response = logout(client)

    assert response.status_code == 204
    assert response.cookies[COOKIE].value == ""
    assert int(response.cookies[COOKIE]["max-age"]) == 0
    assert response.cookies[COOKIE]["path"] == "/api/auth"
    use_cookie(client, token)
    assert refresh(client).status_code == 401


def test_enf04_logout_clear_cookie_keeps_secure_httponly_strict(client: APIClient):
    """The Set-Cookie clearing the refresh token carries the same flags as the one setting it."""
    response = logout(client)

    cookie = response.cookies[COOKIE]
    assert cookie["secure"] is True
    assert cookie["httponly"] is True
    assert cookie["samesite"] == "Strict"
    assert "1970" in cookie["expires"]


def test_ef05_logout_cancels_the_grace_of_the_rotated_token(client: APIClient):
    old = refresh_cookie(client)
    refresh(client)
    logout(client)

    use_cookie(client, old)

    assert refresh(client).status_code == 401


def test_ef05_logout_is_idempotent_without_cookie():
    assert logout(APIClient()).status_code == 204


def test_ef05_logout_with_garbage_cookie_succeeds():
    api = APIClient()
    use_cookie(api, "n'importe quoi")

    assert logout(api).status_code == 204


def test_d43_logout_works_without_access_token(client: APIClient):
    """Public endpoint: the cookie alone is enough, the access token may have expired."""
    client.credentials()

    assert client.post("/api/auth/logout", **CSRF_HEADERS).status_code == 204
