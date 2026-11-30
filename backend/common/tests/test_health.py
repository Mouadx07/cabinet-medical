"""ENF-22: every service exposes a health route."""

from unittest import mock

import pytest
from django.core.cache import cache
from django.db import OperationalError, connection

HEALTH_URL = "/api/health"


@pytest.mark.django_db
def test_enf22_health_returns_ok_without_authentication(api_client):
    response = api_client.get(HEALTH_URL)

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "ok", "cache": "ok"}


@pytest.mark.django_db
def test_enf22_health_returns_503_when_database_unreachable(api_client):
    with mock.patch.object(connection, "cursor", side_effect=OperationalError("down")):
        response = api_client.get(HEALTH_URL)

    assert response.status_code == 503
    assert response.json() == {"status": "error", "database": "down", "cache": "ok"}


@pytest.mark.django_db
def test_enf22_health_reports_degraded_when_cache_down(api_client):
    with mock.patch.object(cache, "set", side_effect=ConnectionError("redis down")):
        response = api_client.get(HEALTH_URL)

    assert response.status_code == 200
    assert response.json() == {"status": "degraded", "database": "ok", "cache": "down"}


def test_enf22_health_rejects_trailing_slash(client):
    # Convention (the coding conventions §5): no trailing slash, no redirect.
    response = client.get(HEALTH_URL + "/")

    assert response.status_code == 404
