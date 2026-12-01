"""Shared helpers for the authentication tests (T-09)."""

from typing import Any

from django.conf import settings
from rest_framework.test import APIClient

from accounts.tests.factories import TEST_PASSWORD

CSRF_HEADERS: dict[str, Any] = {
    "HTTP_X_REQUESTED_WITH": "MediCAB",
    "HTTP_ORIGIN": "https://localhost",
}
GENERIC_401 = {
    "code": "invalid_credentials",
    "message": "E-mail ou mot de passe incorrect.",
    "fields": {},
}


def login(client: APIClient, email: str, password: str = TEST_PASSWORD, **extra: Any) -> Any:
    return client.post(
        "/api/auth/login", {"email": email, "password": password}, format="json", **extra
    )


def refresh_cookie(client: APIClient) -> str:
    return client.cookies[settings.AUTH_REFRESH_COOKIE].value


def use_cookie(client: APIClient, value: str) -> None:
    client.cookies[settings.AUTH_REFRESH_COOKIE] = value


def refresh(client: APIClient, **headers: Any) -> Any:
    return client.post("/api/auth/refresh", **{**CSRF_HEADERS, **headers})


def logout(client: APIClient, **headers: Any) -> Any:
    return client.post("/api/auth/logout", **{**CSRF_HEADERS, **headers})
