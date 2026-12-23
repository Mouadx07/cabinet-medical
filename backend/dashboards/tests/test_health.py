"""System health of the administrator's dashboard (EF-56, D-02, D-29, IA-04)."""

import json
import os
import smtplib
import ssl
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import httpx
import pytest
import respx
from django.conf import settings
from rest_framework.test import APIClient

from accounts.models import Role
from accounts.tests.factories import UserFactory
from dashboards import health
from dashboards.health import ServiceStatus

pytestmark = pytest.mark.django_db

URL = "/api/dashboards/system-health"
AI_HEALTH = f"{settings.AI_SERVICE_URL}/health"


def _get(role: str = Role.ADMIN) -> Any:
    api = APIClient()
    api.force_authenticate(UserFactory.create(role=role))
    return api.get(URL)


def _statuses(body: dict[str, Any]) -> dict[str, str]:
    return {service["key"]: service["status"] for service in body["services"]}


@pytest.fixture
def backups(tmp_path, settings) -> Any:
    settings.BACKUP_DIR = str(tmp_path)
    return tmp_path


# --- Endpoint ---------------------------------------------------------------------------------


def test_ef56_system_health_reports_services_version_and_last_backup(backups, settings):
    settings.APP_VERSION = "1.0.0"
    # File names of `make backup` (T-49).
    older = backups / "medicab-20261201T020000Z.dump.gpg"
    newer = backups / "medicab-20261202T020000Z.dump.gpg"
    older.write_bytes(b"x")
    newer.write_bytes(b"x")
    os.utime(older, (1_780_000_000, 1_780_000_000))
    os.utime(newer, (1_781_000_000, 1_781_000_000))
    (backups / "partial").mkdir()  # a folder is not a backup

    response = _get()

    assert response.status_code == 200
    body = response.json()
    assert body["services"] == [
        {"key": "api", "label": "API", "status": "up"},
        {"key": "database", "label": "Base de données", "status": "up"},
        {"key": "cache", "label": "Cache (Redis)", "status": "up"},
        {"key": "ai", "label": "Service IA", "status": "up"},
        {"key": "ollama", "label": "Ollama", "status": "up"},
        {"key": "mail", "label": "Serveur mail", "status": "up"},
    ]
    assert body["version"] == "1.0.0"
    expected = datetime.fromtimestamp(1_781_000_000, tz=UTC)
    assert datetime.fromisoformat(body["last_backup_at"]) == expected
    assert body["checked_at"]


def test_ef56_last_backup_ignores_companion_files_and_restore_reports(backups):
    backup = backups / "medicab-20261202T020000Z.dump.gpg"
    backup.write_bytes(b"x")
    os.utime(backup, (1_780_000_000, 1_780_000_000))
    # Written later by make backup / make restore, or by hand: none of them is a backup.
    for name in (
        f"{backup.name}.sha256",
        f"{backup.name}.counts.tsv",
        f"{backup.name}.restore.md",
        "notes.txt",
        "autre-20261203T020000Z.dump.gpg",
    ):
        (backups / name).write_text("x", encoding="utf-8")
        os.utime(backups / name, (1_781_000_000, 1_781_000_000))

    expected = datetime.fromtimestamp(1_780_000_000, tz=UTC)
    assert datetime.fromisoformat(_get().json()["last_backup_at"]) == expected


@pytest.mark.parametrize("folder", ["empty", "missing"])
def test_ef56_last_backup_is_null_without_backup(backups, settings, folder):
    if folder == "missing":
        settings.BACKUP_DIR = str(backups / "nowhere")

    assert _get().json()["last_backup_at"] is None


def test_ef56_ai_service_down_makes_ollama_unknown_and_mail_down(monkeypatch):
    monkeypatch.setitem(
        health.NETWORK_PROBES, "ai", lambda: (ServiceStatus.DOWN, ServiceStatus.UNKNOWN)
    )
    monkeypatch.setitem(health.NETWORK_PROBES, "mail", lambda: ServiceStatus.DOWN)
    monkeypatch.setattr(health, "database_ok", lambda: False)

    statuses = _statuses(_get().json())

    assert statuses == {
        "api": "up",
        "database": "down",
        "cache": "up",
        "ai": "down",
        "ollama": "unknown",
        "mail": "down",
    }


def test_ef56_a_crashing_probe_is_a_service_down(monkeypatch):
    def crash() -> Any:
        raise RuntimeError("boom")

    monkeypatch.setitem(health.NETWORK_PROBES, "mail", crash)

    assert _statuses(_get().json())["mail"] == "down"


def test_ia04_ef56_a_hung_probe_does_not_hold_the_check(monkeypatch):
    """A probe stuck past its budget is reported down; the check returns at once after it."""
    release = threading.Event()

    def hung() -> Any:
        release.wait(5)
        return ServiceStatus.UP, ServiceStatus.UP

    monkeypatch.setattr(health, "PROBE_WAIT", 0.05)
    monkeypatch.setitem(health.NETWORK_PROBES, "ai", hung)
    started = time.monotonic()
    try:
        statuses = {s["key"]: s["status"] for s in health.check_services()}
    finally:
        release.set()

    assert time.monotonic() - started < 2
    assert (statuses["ai"], statuses["ollama"]) == ("down", "unknown")


@pytest.mark.parametrize("role", [Role.MEDECIN, Role.SECRETAIRE, Role.RESPONSABLE])
def test_ef56_d02_system_health_is_admin_only(role):
    response = _get(role)

    assert response.status_code == 403


# --- Probes -------------------------------------------------------------------------------


@respx.mock
@pytest.mark.parametrize(
    ("ollama", "expected"), [("up", ServiceStatus.UP), ("down", ServiceStatus.DOWN)]
)
def test_d29_probe_ai_reads_ollama_from_the_ai_service_health(ollama, expected):
    respx.get(AI_HEALTH).respond(200, json={"status": "ok", "ollama": ollama, "model": "m"})

    assert health.probe_ai() == (ServiceStatus.UP, expected)


@respx.mock
@pytest.mark.parametrize(
    "answer",
    [
        httpx.Response(503, json={"status": "ok"}),
        httpx.Response(200, text="<html>"),
        httpx.Response(200, json=["ok"]),
        httpx.ConnectError("refused"),
        httpx.ReadTimeout("slow"),
    ],
)
def test_ia04_probe_ai_down_means_ollama_unknown(answer):
    route = respx.get(AI_HEALTH)
    if isinstance(answer, Exception):
        route.side_effect = answer
    else:
        route.return_value = answer

    assert health.probe_ai() == (ServiceStatus.DOWN, ServiceStatus.UNKNOWN)


def test_ia04_probe_ai_uses_the_short_timeout(monkeypatch):
    seen: dict[str, Any] = {}

    def fake_get(url: str, timeout: httpx.Timeout, **_: Any) -> Any:
        seen.update(url=url, timeout=timeout)
        raise httpx.ConnectTimeout("slow")

    monkeypatch.setattr(httpx, "get", fake_get)

    health.probe_ai()

    assert seen["url"] == AI_HEALTH
    assert seen["timeout"].connect == health.AI_PROBE_TIMEOUT
    assert seen["timeout"].read == health.AI_PROBE_TIMEOUT


def test_d29_ia04_ai_probe_outlasts_the_ai_service_ollama_budget():
    """The AI service answers « ollama: down » only after its own 2 s Ollama budget
    (ai-service/app/config.py MAX_DOWN_DETECTION_TIMEOUT): the probe must wait longer, and
    the check must still end under 3 s."""
    ai_service_ollama_budget = 2.0

    assert ai_service_ollama_budget < health.AI_PROBE_TIMEOUT < health.PROBE_WAIT < 3


def test_ia04_internal_probes_do_not_load_the_public_certificates(settings, monkeypatch):
    """Both probes are plain HTTP on the internal network: reading the public CA bundle on
    each call took about 1 s on a slow machine, enough to push a hung AI service past 3 s."""

    def load_ca_bundle(*_: Any, **__: Any) -> Any:
        raise AssertionError("the public CA bundle must not be loaded for an http:// probe")

    monkeypatch.setattr(ssl, "create_default_context", load_ca_bundle)
    with slow_ai_service(0) as url:
        settings.AI_SERVICE_URL = settings.PROMETHEUS_URL = url

        assert health.probe_ai() == (ServiceStatus.UP, ServiceStatus.DOWN)
        assert health.probe_prometheus() is True


def test_ia04_an_https_probe_keeps_the_certificate_verification():
    assert health._tls("https://ai.example/health") is True
    context = health._tls("http://ai-service:8001/health")
    assert isinstance(context, ssl.SSLContext)
    assert context.verify_mode is ssl.CERT_REQUIRED
    assert context.check_hostname is True


# A real-socket timing check: run on its own (`make test-backend-slow`, CI), since parallel
# workers on a loaded machine skew wall-clock timings (3.06 s and 3.3 s seen under -n 4).
@pytest.mark.slow
@pytest.mark.parametrize(
    ("delay", "expected"),
    [
        # Ollama hung: the AI service answers after its 2 s budget → AI up, Ollama down.
        (2.1, (ServiceStatus.UP, ServiceStatus.DOWN)),
        # The AI service itself hangs → down, Ollama unknown, within the probe budget.
        (6.0, (ServiceStatus.DOWN, ServiceStatus.UNKNOWN)),
    ],
)
def test_ia04_ai_probe_over_a_real_socket(settings, delay, expected):
    with slow_ai_service(delay) as url:
        settings.AI_SERVICE_URL = url
        started = time.monotonic()

        assert health.probe_ai() == expected
        assert time.monotonic() - started < 3


@contextmanager
def slow_ai_service(delay: float) -> Iterator[str]:
    """A local HTTP server answering /health like the AI service, after `delay` seconds."""
    release = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            release.wait(delay)
            body = json.dumps({"status": "ok", "ollama": "down", "model": "m"}).encode()
            try:
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except OSError:
                pass  # the probe gave up first

        def log_message(self, *args: Any) -> None:
            return None

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        release.set()
        server.shutdown()
        server.server_close()


class FakeSMTP:
    calls: list[tuple[str, int, float]] = []
    noop_code = 250

    def __init__(self, host: str, port: int, timeout: float) -> None:
        FakeSMTP.calls.append((host, port, timeout))

    def __enter__(self) -> "FakeSMTP":
        return self

    def __exit__(self, *args: Any) -> None:
        return None

    def noop(self) -> tuple[int, bytes]:
        return self.noop_code, b"OK"


@pytest.mark.parametrize(("code", "expected"), [(250, ServiceStatus.UP), (421, ServiceStatus.DOWN)])
def test_ef56_probe_mail_noop(monkeypatch, settings, code, expected):
    settings.EMAIL_HOST, settings.EMAIL_PORT = "mail.test", 1025
    FakeSMTP.calls = []
    monkeypatch.setattr(FakeSMTP, "noop_code", code)
    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)

    assert health.probe_mail() == expected
    assert FakeSMTP.calls == [("mail.test", 1025, health.PROBE_TIMEOUT)]


@pytest.mark.parametrize(
    "error", [ConnectionRefusedError(), TimeoutError(), smtplib.SMTPServerDisconnected()]
)
def test_ef56_probe_mail_unreachable_is_down(monkeypatch, error):
    def refuse(*args: Any, **kwargs: Any) -> Any:
        raise error

    monkeypatch.setattr(smtplib, "SMTP", refuse)

    assert health.probe_mail() == ServiceStatus.DOWN
