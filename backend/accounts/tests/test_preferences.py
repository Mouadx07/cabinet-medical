"""Theme remembered per user on the server (EF-72, T-55)."""

import pytest
from rest_framework.test import APIClient

from accounts.models import Role, User, UserPreference
from accounts.tests.factories import TEST_PASSWORD, UserFactory

pytestmark = pytest.mark.django_db

URL = "/api/auth/me/preferences"


def _client(user: User) -> APIClient:
    api = APIClient()
    api.force_authenticate(user)
    return api


def test_ef72_me_reports_the_light_theme_until_the_user_chooses():
    user = UserFactory.create(role=Role.SECRETAIRE)

    body = _client(user).get("/api/auth/me").json()

    assert body["theme"] == "light"
    assert not UserPreference.objects.filter(user=user).exists()


@pytest.mark.parametrize("role", list(Role))
def test_ef72_every_role_may_choose_the_dark_theme(role: Role):
    user = UserFactory.create(role=role)
    api = _client(user)

    response = api.patch(URL, {"theme": "dark"}, format="json")

    assert response.status_code == 200
    assert response.json() == {"theme": "dark"}
    assert api.get("/api/auth/me").json()["theme"] == "dark"


def test_ef72_theme_is_remembered_per_user():
    doctor = UserFactory.create(role=Role.MEDECIN)
    secretary = UserFactory.create(role=Role.SECRETAIRE)

    _client(doctor).patch(URL, {"theme": "dark"}, format="json")

    assert _client(doctor).get("/api/auth/me").json()["theme"] == "dark"
    assert _client(secretary).get("/api/auth/me").json()["theme"] == "light"


def test_ef72_switching_back_to_light_updates_the_same_preference():
    user = UserFactory.create(role=Role.RESPONSABLE)
    api = _client(user)

    api.patch(URL, {"theme": "dark"}, format="json")
    api.patch(URL, {"theme": "light"}, format="json")

    assert UserPreference.objects.filter(user=user).count() == 1
    assert api.get("/api/auth/me").json()["theme"] == "light"


def test_ef72_login_returns_the_remembered_theme():
    user = UserFactory.create(role=Role.MEDECIN)
    _client(user).patch(URL, {"theme": "dark"}, format="json")

    response = APIClient().post(
        "/api/auth/login", {"email": user.email, "password": TEST_PASSWORD}, format="json"
    )

    assert response.status_code == 200
    assert response.json()["user"]["theme"] == "dark"


@pytest.mark.parametrize("payload", [{"theme": "blue"}, {"theme": ""}, {}])
def test_ef72_rejects_an_unknown_theme(payload: dict[str, str]):
    user = UserFactory.create(role=Role.ADMIN)

    response = _client(user).patch(URL, payload, format="json")

    assert response.status_code == 400
    body = response.json()
    assert body["code"] == "validation_error"
    assert "theme" in body["fields"]
    assert not UserPreference.objects.filter(user=user).exists()


def test_ef72_preferences_require_authentication():
    response = APIClient().patch(URL, {"theme": "dark"}, format="json")

    assert response.status_code == 401


def test_d19_preferences_refused_while_a_password_change_is_forced():
    user = UserFactory.create(role=Role.SECRETAIRE, must_change_password=True)

    response = _client(user).patch(URL, {"theme": "dark"}, format="json")

    assert response.status_code == 403
    assert response.json()["code"] == "password_change_required"
