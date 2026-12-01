import pytest
from rest_framework.test import APIClient

from accounts.models import User
from accounts.tests.factories import UserFactory


@pytest.fixture
def api_client() -> APIClient:
    return APIClient()


@pytest.fixture
def user(db: None) -> User:
    return UserFactory.create()


@pytest.fixture
def auth_client(api_client: APIClient, user: User) -> APIClient:
    api_client.force_authenticate(user)
    return api_client


@pytest.fixture(autouse=True)
def _clear_cache() -> None:
    """Throttle counters and refresh-grace keys (D-17, D-22) must not leak between tests."""
    from django.core.cache import cache

    cache.clear()
