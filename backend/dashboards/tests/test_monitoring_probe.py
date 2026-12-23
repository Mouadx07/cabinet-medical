"""Supervision link of the system health (T-64): EF-56, ENF-26, D-66, IA-04.

The backend probes Prometheus's `/-/ready` on the internal `metrics` network: ready → the
page links to Grafana; refused, slow or not 200 → « Supervision non activée », within 500 ms,
never a 500. The answer is kept 60 s.
"""

import time
from typing import Any

import httpx
import pytest
import respx
from django.conf import settings
from rest_framework.test import APIClient

from accounts.models import Role
from accounts.tests.factories import UserFactory
from dashboards import health

pytestmark = pytest.mark.django_db

READY = f"{settings.PROMETHEUS_URL}/-/ready"


def _health() -> Any:
    api = APIClient()
    api.force_authenticate(UserFactory.create(role=Role.ADMIN))
    response = api.get("/api/dashboards/system-health")
    assert response.status_code == 200
    return response.json()


@pytest.fixture
def real_probe(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(health.NETWORK_PROBES, "monitoring", health.probe_prometheus)
    health.reset_monitoring_cache()


@respx.mock
def test_d66_prometheus_ready_enables_the_grafana_link(real_probe: None) -> None:
    respx.get(READY).respond(200, text="Prometheus Server is Ready.")

    body = _health()

    assert body["monitoring"] == {"enabled": True, "grafana_url": settings.GRAFANA_URL}
    assert settings.GRAFANA_URL == "http://127.0.0.1:3000"


@respx.mock
@pytest.mark.parametrize(
    "mock",
    [
        {"side_effect": httpx.ConnectError("refused")},  # profile off: nothing listens
        {"side_effect": httpx.ConnectTimeout("no route")},
        {"side_effect": httpx.ReadTimeout("slow")},  # > 500 ms
        {"return_value": httpx.Response(503, text="Service Unavailable")},
        {"return_value": httpx.Response(404)},
    ],
)
def test_d66_unreachable_or_not_ready_prometheus_means_off(
    real_probe: None, mock: dict[str, Any]
) -> None:
    respx.get(READY).mock(**mock)

    started = time.perf_counter()
    body = _health()

    assert body["monitoring"]["enabled"] is False
    assert body["monitoring"]["grafana_url"] == settings.GRAFANA_URL
    assert time.perf_counter() - started < 3  # IA-04: the page stays fast


def test_d66_probe_timeout_is_at_most_500_ms(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: dict[str, Any] = {}

    def fake_get(url: str, timeout: httpx.Timeout, **_: Any) -> httpx.Response:
        seen["url"], seen["timeout"] = url, timeout
        raise httpx.ReadTimeout("slow")

    monkeypatch.setattr(health.httpx, "get", fake_get)

    assert health.probe_prometheus() is False
    assert seen["url"] == READY
    assert seen["timeout"].read is not None and seen["timeout"].read <= 0.5
    assert seen["timeout"].connect is not None and seen["timeout"].connect <= 0.5


def test_d66_probe_never_raises(monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(*_: Any, **__: Any) -> httpx.Response:
        raise RuntimeError("unexpected")

    monkeypatch.setattr(health.httpx, "get", boom)

    assert health.probe_prometheus() is False


def test_d66_probe_result_is_cached_60_seconds(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[int] = []
    clock = {"now": 1_000.0}
    monkeypatch.setattr(health.time, "monotonic", lambda: clock["now"])

    def probe() -> bool:
        calls.append(1)
        return True

    monkeypatch.setitem(health.NETWORK_PROBES, "monitoring", probe)
    health.reset_monitoring_cache()

    assert health.monitoring_enabled() is True
    clock["now"] += 59
    assert health.monitoring_enabled() is True
    assert len(calls) == 1  # within 60 s: no second probe

    clock["now"] += 2
    assert health.monitoring_enabled() is True
    assert len(calls) == 2  # after 60 s: probed again


def test_d66_off_by_default_in_the_health_payload() -> None:
    body = _health()

    assert body["monitoring"] == {"enabled": False, "grafana_url": "http://127.0.0.1:3000"}
