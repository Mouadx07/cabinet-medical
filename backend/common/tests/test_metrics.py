"""Prometheus metrics of the backend (T-64): ENF-26, D-66, ENF-23, IA-07, EF-56, EF-74.

The metrics are process-wide: tests compare a sample before and after their requests.
"""

import json
import os
import re
import subprocess
import sys
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from django.test import Client
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role
from accounts.tests.factories import UserFactory
from ai_gateway.models import AICallResult
from ai_gateway.tests.test_soap_draft import (  # noqa: F401 - fixtures
    SOAP_URL,
    _ok,
    _post,
    _service_error,
    consultation,
    doctor,
    patient,
)
from common import metrics
from patients.tests.factories import PatientFactory
from scheduling.models import AppointmentStatus
from scheduling.tests.factories import AppointmentFactory

pytestmark = pytest.mark.django_db

BACKEND_DIR = Path(__file__).resolve().parents[2]


def sample(name: str, **labels: str) -> float:
    return metrics.REGISTRY.get_sample_value(name, labels) or 0.0


def http(route: str, method: str = "GET", status_class: str = "2xx") -> dict[str, str]:
    return {"service": "backend", "method": method, "route": route, "status_class": status_class}


def scrape() -> str:
    response = Client().get("/metrics")
    assert response.status_code == 200
    assert response["Content-Type"].startswith("text/plain")
    return response.content.decode()


def admin_client(role: str = Role.ADMIN) -> APIClient:
    api = APIClient()
    api.force_authenticate(UserFactory.create(role=role))
    return api


# --- HTTP ------------------------------------------------------------------------------------


def test_enf26_request_increments_duration_and_count() -> None:
    labels = http("/api/patients")
    count = sample("medicab_http_requests_total", **labels)
    observed = sample("medicab_http_request_duration_seconds_count", **labels)
    total = sample("medicab_http_request_duration_seconds_sum", **labels)

    response = admin_client(Role.SECRETAIRE).get("/api/patients")

    assert response.status_code == 200
    assert sample("medicab_http_requests_total", **labels) == count + 1
    assert sample("medicab_http_request_duration_seconds_count", **labels) == observed + 1
    assert sample("medicab_http_request_duration_seconds_sum", **labels) > total


def test_enf26_status_class_and_method_labels() -> None:
    labels = http("/api/patients", method="POST", status_class="4xx")
    count = sample("medicab_http_requests_total", **labels)

    admin_client(Role.SECRETAIRE).post("/api/patients", {}, format="json")

    assert sample("medicab_http_requests_total", **labels) == count + 1


def test_enf26_route_label_is_url_template() -> None:
    record = PatientFactory.create()
    api = admin_client(Role.SECRETAIRE)
    detail = http("/api/patients/{pk}")
    export = http("/api/patients/{patient_id}/export/pdf", status_class="4xx")
    before = sample("medicab_http_requests_total", **detail)

    assert api.get(f"/api/patients/{record.pk}").status_code == 200
    api.get(f"/api/patients/{record.pk}/export/pdf")  # 403 for a secretary: still templated

    assert sample("medicab_http_requests_total", **detail) == before + 1
    assert sample("medicab_http_requests_total", **export) >= 1
    for line in scrape().splitlines():
        if line.startswith("medicab_http_"):
            labels = line[line.index("{") : line.rindex("}")]
            assert str(record.pk) not in labels
            assert not re.search(r'route="[^"]*\d', labels), line


@pytest.mark.parametrize(
    ("route", "expected"),
    [
        (r"^api/patients/(?P<pk>[^/.]+)$", "/api/patients/{pk}"),
        (r"^api/patients$", "/api/patients"),
        ("api/patients/<uuid:patient_id>/export/pdf", "/api/patients/{patient_id}/export/pdf"),
        (r"^api/invoices/(?P<pk>[^/.]+)/credit-notes$", "/api/invoices/{pk}/credit-notes"),
        (r"^api/x/(?P<a>(?:b|c)+)/(?P<d>\d{2})\Z", "/api/x/{a}/{d}"),
        ("api/health", "/api/health"),
    ],
)
def test_enf26_route_template_normalisation(route: str, expected: str) -> None:
    assert metrics.route_template(route) == expected


def test_enf26_unknown_url_is_labelled_unmatched() -> None:
    labels = http("unmatched", status_class="4xx")
    count = sample("medicab_http_requests_total", **labels)

    assert Client().get("/api/patients-9f8e7d/123456").status_code == 404
    assert Client().get("/random/path/42").status_code == 404

    assert sample("medicab_http_requests_total", **labels) == count + 2
    text = scrape()
    assert "9f8e7d" not in text
    assert "random" not in text


def test_enf26_metrics_and_health_are_not_recorded() -> None:
    Client().get("/api/health")
    scrape()

    text = scrape()

    assert 'route="/metrics"' not in text
    assert 'route="/api/health"' not in text


def test_enf26_metrics_answers_get_only() -> None:
    assert Client().post("/metrics").status_code == 405


def test_enf26_no_label_contains_patient_data() -> None:
    record = PatientFactory.create(
        first_name="Zineb",
        last_name="Ouazzani",
        cin="QX918273",
        phone="+212677112233",
        email="zineb.ouazzani@exemple.ma",
    )
    api = admin_client(Role.SECRETAIRE)
    for query in ("Ouazzani", "Zineb", "QX918273", "+212677112233", "0677112233"):
        assert api.get("/api/patients", {"search": query}).status_code == 200
    assert api.get(f"/api/patients/{record.pk}").status_code == 200
    api.get(f"/api/patients/{record.pk}?cin=QX918273&phone=0677112233")

    text = scrape()

    for value in ("Zineb", "Ouazzani", "QX918273", "212677112233", "0677112233", "zineb."):
        assert value.lower() not in text.lower(), value
    assert str(record.pk) not in text
    assert metrics.label_names(text) <= metrics.LABEL_NAMES
    assert metrics.metric_names(text) <= metrics.METRIC_NAMES


# --- AI calls --------------------------------------------------------------------------------


@respx.mock
@pytest.mark.parametrize(
    ("mock", "outcome"),
    [
        ({"return_value": None}, AICallResult.SUCCESS),
        ({"side_effect": httpx.ReadTimeout}, AICallResult.TIMEOUT),
        ({"side_effect": httpx.ConnectError}, AICallResult.UNAVAILABLE),
        ({"return_value": _service_error(503, "ai_busy")}, AICallResult.BUSY),
    ],
)
def test_enf26_ai_call_metrics_by_function_and_outcome(
    doctor: Any,  # noqa: F811
    consultation: Any,  # noqa: F811
    mock: dict[str, Any],
    outcome: str,
) -> None:
    respx.post(SOAP_URL).mock(**(mock if mock.get("return_value", 1) else {"return_value": _ok()}))
    labels = {"function": "soap_draft", "outcome": str(outcome)}
    calls = sample("medicab_ai_calls_total", **labels)
    timed = sample("medicab_ai_call_duration_seconds_count", **labels)

    _post(doctor, consultation)

    assert sample("medicab_ai_calls_total", **labels) == calls + 1
    assert sample("medicab_ai_call_duration_seconds_count", **labels) == timed + 1
    assert metrics.label_names(scrape()) <= metrics.LABEL_NAMES


def test_enf26_ai_call_without_start_time_is_not_timed() -> None:
    from ai_gateway.services import record_ai_call

    labels = {"function": "transcription", "outcome": "error"}
    before = sample("medicab_ai_calls_total", **labels)

    record_ai_call(
        UserFactory.create(role=Role.MEDECIN),
        feature="transcription",
        model="",
        prompt_version="",
        duration_ms=10,
        result=AICallResult.ERROR,
    )

    assert sample("medicab_ai_calls_total", **labels) == before


# --- Scrape-time gauges ----------------------------------------------------------------------


def _gauge(text: str, name: str) -> float | None:
    match = re.search(rf"^{name} (\S+)$", text, re.MULTILINE)
    return float(match.group(1)) if match else None


def test_enf26_backup_gauge_is_zero_without_backup(settings: Any, tmp_path: Path) -> None:
    settings.BACKUP_DIR = str(tmp_path)

    assert _gauge(scrape(), "medicab_backup_last_success_timestamp_seconds") == 0.0


def test_enf26_backup_gauge_is_the_last_backup_time(settings: Any, tmp_path: Path) -> None:
    settings.BACKUP_DIR = str(tmp_path)
    backup = tmp_path / "medicab-20261220T020000Z.dump.gpg"
    backup.write_bytes(b"x")
    when = datetime(2026, 12, 20, 2, 0, tzinfo=UTC).timestamp()
    os.utime(backup, (when, when))
    (tmp_path / "medicab-20261221T020000Z.dump.gpg.sha256").write_text("later companion file")

    assert _gauge(scrape(), "medicab_backup_last_success_timestamp_seconds") == when


def test_enf26_noshow_gauges_absent_without_model() -> None:
    text = scrape()

    assert "medicab_noshow_model_auc" not in text
    assert "medicab_noshow_model_trained_timestamp_seconds" not in text


def test_enf26_noshow_gauges_from_published_metadata() -> None:
    from predictions.services import METADATA_FILE, model_dir

    directory = model_dir()
    directory.mkdir(parents=True, exist_ok=True)
    trained = datetime(2026, 12, 10, 9, 30, tzinfo=UTC)
    metadata = {"auc": 0.71, "baseline_auc": 0.62, "trained_at": trained.isoformat()}
    (directory / METADATA_FILE).write_text(json.dumps(metadata), encoding="utf-8")

    text = scrape()

    assert _gauge(text, "medicab_noshow_model_auc") == 0.71
    assert _gauge(text, "medicab_noshow_model_baseline_auc") == 0.62
    assert _gauge(text, "medicab_noshow_model_trained_timestamp_seconds") == trained.timestamp()


def test_enf26_business_gauges_count_today_clinic_wide() -> None:
    today = timezone.localdate()
    zone = timezone.get_current_timezone()

    def at(hour: int, day: Any = today) -> datetime:
        return timezone.make_aware(datetime.combine(day, datetime.min.time()), zone) + timedelta(
            hours=hour
        )

    AppointmentFactory.create(start=at(9), status=AppointmentStatus.ARRIVED)
    AppointmentFactory.create(start=at(10), status=AppointmentStatus.ARRIVED)
    AppointmentFactory.create(start=at(11), status=AppointmentStatus.SCHEDULED)
    AppointmentFactory.create(start=at(12), status=AppointmentStatus.DONE)
    AppointmentFactory.create(start=at(13), status=AppointmentStatus.CANCELLED)
    AppointmentFactory.create(start=at(10, today + timedelta(days=1)))

    text = scrape()

    assert _gauge(text, "medicab_appointments_today") == 4
    assert _gauge(text, "medicab_patients_waiting") == 2
    assert "doctor" not in metrics.label_names(text)


def test_enf26_failing_gauge_source_is_omitted_not_a_500(monkeypatch: pytest.MonkeyPatch) -> None:
    def broken() -> Any:
        raise RuntimeError("database down")

    monkeypatch.setattr(metrics.BusinessCollector, "SOURCES", (broken, metrics._backup))

    text = scrape()

    assert "medicab_appointments_today" not in text
    assert "medicab_backup_last_success_timestamp_seconds" in text


# --- Multiprocess (gunicorn workers) ---------------------------------------------------------

WORKER = """
from common import metrics
metrics.observe_request("GET", "/api/patients", 200, 0.12)
metrics.observe_ai_call("soap_draft", "success", 7.5)
"""


def test_enf26_multiprocess_collection_adds_up_the_workers(tmp_path: Path) -> None:
    env = {**os.environ, "PROMETHEUS_MULTIPROC_DIR": str(tmp_path)}
    for _ in range(2):  # two gunicorn workers, two processes
        subprocess.run(  # noqa: S603 - fixed arguments, test only
            [sys.executable, "-c", WORKER], cwd=BACKEND_DIR, env=env, check=True, timeout=60
        )
    assert len(list(tmp_path.glob("*.db"))) >= 2

    text = metrics.render(multiproc_dir=str(tmp_path)).decode()

    line = (
        'medicab_http_requests_total{method="GET",route="/api/patients",'
        'service="backend",status_class="2xx"} 2.0'
    )
    assert line in text
    assert (
        'medicab_ai_call_duration_seconds_count{function="soap_draft",outcome="success"} 2.0'
        in text
    )
    assert metrics.label_names(text) <= metrics.LABEL_NAMES


def test_d66_base_settings_allow_the_scrape_host() -> None:
    text = (BACKEND_DIR / "config" / "settings" / "base.py").read_text(encoding="utf-8")
    assert re.search(
        r'ALLOWED_HOSTS = \[\*env_list\("DJANGO_ALLOWED_HOSTS", "localhost"\), "backend"\]', text
    )


# --- Alert rules stay in step with the URL conf (ENF-11, ENF-12, D-66) ------------------------


def _latency_exclusion() -> re.Pattern[str]:
    import yaml

    alerts = BACKEND_DIR.parent / "infra" / "prometheus" / "alerts.yml"
    rules = {
        rule["alert"]: rule["expr"]
        for group in yaml.safe_load(alerts.read_text(encoding="utf-8"))["groups"]
        for rule in group["rules"]
    }
    found = {
        re.search(r'route!~"((?:[^"\\]|\\.)*)"', rules[name]).group(1)  # type: ignore[union-attr]
        for name in ("ApiReadLatencyHigh", "ApiWriteLatencyHigh")
    }
    assert len(found) == 1  # the same exclusion on reads and writes
    # PromQL string → regex (`\\{` is `\{`); Prometheus anchors label regexes.
    return re.compile(found.pop().replace("\\\\", "\\"))


def _routes() -> Iterator[tuple[str, list[str]]]:
    from django.urls import URLPattern, URLResolver, get_resolver

    def walk(patterns: list[Any], prefix: str = "") -> Iterator[tuple[str, Any]]:
        for pattern in patterns:
            if isinstance(pattern, URLResolver):
                yield from walk(pattern.url_patterns, prefix + str(pattern.pattern))
            elif isinstance(pattern, URLPattern):
                yield prefix + str(pattern.pattern), pattern.callback

    for route, callback in walk(get_resolver().url_patterns):
        cls = getattr(callback, "cls", None)
        renderers = [r.__name__ for r in getattr(cls, "renderer_classes", [])]
        for method in (getattr(callback, "actions", None) or {}).values():
            handler = getattr(cls, method, None)
            renderers += [
                r.__name__ for r in getattr(handler, "kwargs", {}).get("renderer_classes", [])
            ]
        yield metrics.route_template(route), renderers


def test_enf11_every_pdf_and_ai_route_is_left_out_of_the_latency_alerts() -> None:
    excluded = _latency_exclusion()
    pdf_or_ai = [
        route for route, renderers in _routes() if "PDFRenderer" in renderers or "/ai/" in route
    ]
    assert len(pdf_or_ai) >= 10  # 7 PDF routes, 3 AI routes today
    for route in pdf_or_ai:
        assert excluded.fullmatch(route), f"{route} counts toward ENF-11/ENF-12"
    for route in ("/api/patients", "/api/patients/{pk}", "/api/invoices/{pk}", "/api/payments"):
        assert not excluded.fullmatch(route), route
