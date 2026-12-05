"""Anti-caching headers on API responses (ENF-01, OWASP ASVS 4.0.3 8.2.1, T-48)."""

import pytest
from django.http import HttpRequest, HttpResponse

from common.cache_control import NoStoreMiddleware


@pytest.mark.django_db
def test_enf01_asvs821_authenticated_api_data_is_never_cached(auth_client):
    response = auth_client.get("/api/auth/me")

    assert response.status_code == 200
    assert response["Cache-Control"] == "no-store"


@pytest.mark.django_db
def test_enf01_asvs821_error_responses_are_never_cached(api_client):
    response = api_client.get("/api/patients")

    assert response.status_code == 401
    assert response["Cache-Control"] == "no-store"


def test_enf01_asvs821_view_cache_control_is_kept():
    def view(_request: HttpRequest) -> HttpResponse:
        response = HttpResponse(b"%PDF")
        response["Cache-Control"] = "private, max-age=60"
        return response

    response = NoStoreMiddleware(view)(HttpRequest())

    assert response["Cache-Control"] == "private, max-age=60"
