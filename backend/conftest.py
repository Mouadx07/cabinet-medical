import socket
from types import SimpleNamespace
from typing import Any

import pytest
from rest_framework.test import APIClient

from accounts.models import User
from accounts.tests.factories import UserFactory


@pytest.hookimpl(tryfirst=True)
def pytest_runtest_setup(item: pytest.Item) -> None:
    """Refuse a transaction=True test when the test databases are reused (`make check`).

    Such a test ends with a flush that empties the whole database, data-migration rows
    included (settings_app 0002), and a reused database never gets them back: the next run
    fails for no visible reason. Checked before any fixture, so nothing is flushed. CI runs
    with --create-db, where this does not apply.
    """
    config = item.config
    reused = config.getoption("reuse_db", default=False)
    if not reused or config.getoption("create_db", default=False):
        return
    marker = item.get_closest_marker("django_db")
    if marker and marker.kwargs.get("transaction"):
        pytest.fail(
            "transaction=True flushes the reused test database (--reuse-db): write the test "
            "inside the test transaction, or run it with --create-db.",
            pytrace=False,
        )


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


@pytest.fixture(autouse=True)
def _offline_proxy_lookup(monkeypatch: pytest.MonkeyPatch) -> None:
    """The trusted proxy « nginx » (D-22) exists only inside Docker. Elsewhere its DNS lookup
    fails, after 2 to 4 s on some hosts, once a minute in whichever test comes first: it broke
    the < 3 s assertions of the system health (IA-04). It now fails at once, same result."""
    from common import request_context

    def unknown_host(host: str, port: object) -> None:
        raise socket.gaierror(f"tests are offline: {host}")

    monkeypatch.setattr(request_context, "socket", SimpleNamespace(getaddrinfo=unknown_host))


@pytest.fixture(autouse=True)
def _offline_health_probes(monkeypatch: pytest.MonkeyPatch) -> None:
    """The system health (EF-56) never reaches the network in tests: the AI service and the
    mail server answer « up » unless a test replaces the probe. The probes themselves are
    tested directly (dashboards/tests/test_health.py)."""
    from dashboards import health

    monkeypatch.setitem(
        health.NETWORK_PROBES, "ai", lambda: (health.ServiceStatus.UP, health.ServiceStatus.UP)
    )
    monkeypatch.setitem(health.NETWORK_PROBES, "mail", lambda: health.ServiceStatus.UP)
    # Supervision off (no Prometheus) unless a test says otherwise; no cached probe leaks.
    monkeypatch.setitem(health.NETWORK_PROBES, "monitoring", lambda: False)
    health.reset_monitoring_cache()


@pytest.fixture(autouse=True)
def _ml_models_dir(settings: Any, tmp_path_factory: pytest.TempPathFactory) -> None:
    """No test reads or writes the real no-show model volume (EF-74): each test starts with
    an empty models folder of its own (no model published)."""
    from predictions import services

    settings.ML_MODELS_DIR = str(tmp_path_factory.mktemp("ml-models"))
    services._CACHE.clear()
