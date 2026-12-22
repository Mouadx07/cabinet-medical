"""Supervision, profile `monitoring` (T-64): ENF-26, ENF-11, ENF-12, ENF-22, ENF-24, IA-06,
IA-10, D-28, D-66. Static checks of compose, nginx, Prometheus and Grafana, and the compose
configuration as Docker parses it."""

import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest
import yaml
from test_init_env import _run, _values

from conftest import NGINX, ROOT, read

PROMETHEUS = ROOT / "infra" / "prometheus"
GRAFANA = ROOT / "infra" / "grafana"
DASHBOARD = GRAFANA / "dashboards" / "medicab-exploitation.json"
SECURITY_INCLUDE = "include /etc/nginx/snippets/security-headers.conf;"
MONITORING = {"prometheus", "grafana"}


def _networks(service: dict[str, Any]) -> set[str]:
    networks = service.get("networks", [])
    return set(networks if isinstance(networks, list) else networks.keys())


def _yaml(path: Path) -> Any:
    return yaml.safe_load(read(path))


# --- nginx -----------------------------------------------------------------------------------


def _locations(text: str) -> list[tuple[int, str, str]]:
    """(position, matcher, body) of every location block."""
    return [
        (m.start(), m.group(1).strip(), m.group(2))
        for m in re.finditer(r"^\s*location\s+([^{]+)\{([^}]*)\}", text, re.MULTILINE)
    ]


def test_enf26_nginx_returns_404_for_metrics() -> None:
    api = read(NGINX / "snippets" / "api.conf")
    blocks = {matcher: (pos, body) for pos, matcher, body in _locations(api)}
    proxy_pos = blocks["^~ /api"][0]
    for matcher in ("^~ /metrics", "^~ /api/metrics"):
        pos, body = blocks[matcher]
        assert "return 404;" in body, matcher
        assert SECURITY_INCLUDE in body, matcher
        assert pos < proxy_pos, matcher  # before the /api proxy
        assert "proxy_pass" not in body, matcher
    # `^~` prefixes, longer than `/api` and `/`: nginx picks them over the /api proxy and the
    # SPA fallback and never tries a regex location after them.
    for conf in ("default.conf", "dev.conf"):
        text = read(NGINX / conf)
        include = text.index("include /etc/nginx/snippets/api.conf;")
        assert include < text.index("location /"), conf


# --- Compose ---------------------------------------------------------------------------------


def test_d66_monitoring_services_only_under_profile(services: dict[str, Any]) -> None:
    for name in MONITORING:
        assert services[name]["profiles"] == ["monitoring"], name
    for name, service in services.items():
        if name not in MONITORING | {"ollama"}:
            assert "profiles" not in service, name
        # No default service waits for the supervision.
        assert not MONITORING & set(service.get("depends_on", {})) or name in MONITORING, name


def test_d66_monitoring_images_and_health(services: dict[str, Any]) -> None:
    for name in MONITORING:
        service = services[name]
        assert service["image"] == f"medicab/{name}:local", name
        assert service["build"] == f"./infra/{name}", name
        assert service["restart"] == "unless-stopped", name
        assert service["healthcheck"]["test"], name
    assert "9090/-/ready" in " ".join(services["prometheus"]["healthcheck"]["test"])
    assert "3000/api/health" in " ".join(services["grafana"]["healthcheck"]["test"])
    assert services["prometheus"]["volumes"] == ["prometheus-data:/prometheus"]
    assert services["grafana"]["volumes"] == ["grafana-data:/var/lib/grafana"]


def test_d66_grafana_bound_to_localhost_only(services: dict[str, Any]) -> None:
    assert services["grafana"]["ports"] == ["127.0.0.1:3000:3000"]
    assert "ports" not in services["prometheus"]
    assert "expose" not in services["prometheus"]


def test_d66_metrics_network_is_internal_and_membership(compose: dict[str, Any]) -> None:
    services = compose["services"]
    assert compose["networks"]["metrics"] == {"internal": True}
    members = {name for name, service in services.items() if "metrics" in _networks(service)}
    assert members == {"prometheus", "grafana", "backend", "ai-service"}
    assert _networks(services["prometheus"]) == {"metrics"}
    assert _networks(services["grafana"]) == {"metrics", "public"}
    # Grafana never reaches postgres, redis or the AI service's internal network.
    assert "internal" not in _networks(services["grafana"])


def test_d66_grafana_anonymous_off_and_password_from_env(services: dict[str, Any]) -> None:
    env = services["grafana"]["environment"]
    assert env["GF_SECURITY_ADMIN_USER"] == "admin"
    assert env["GF_SECURITY_ADMIN_PASSWORD"] == "${GRAFANA_ADMIN_PASSWORD:-}"  # noqa: S105
    # Never Grafana's default `admin` password: the image refuses to start without one.
    entrypoint = read(GRAFANA / "entrypoint.sh")
    assert '[ -n "${GF_SECURITY_ADMIN_PASSWORD:-}" ]' in entrypoint
    assert "exit 1" in entrypoint
    assert "exec grafana server --homepath=/usr/share/grafana" in entrypoint
    assert 'ENTRYPOINT ["/usr/local/bin/medicab-grafana"]' in read(GRAFANA / "Dockerfile")
    for key in (
        "GF_AUTH_ANONYMOUS_ENABLED",
        "GF_USERS_ALLOW_SIGN_UP",
        "GF_ANALYTICS_REPORTING_ENABLED",
        "GF_ANALYTICS_CHECK_FOR_UPDATES",
        "GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES",
        "GF_NEWS_NEWS_FEED_ENABLED",
    ):
        assert env[key] == "false", key
    assert env["GF_SECURITY_DISABLE_GRAVATAR"] == "true"
    assert env["GF_USERS_DEFAULT_LANGUAGE"] == "fr-FR"


def test_d66_init_env_generates_grafana_password(tmp_path: Path) -> None:
    shutil.copy(ROOT / ".env.example", tmp_path / ".env.example")
    assert _values(tmp_path / ".env.example")["GRAFANA_ADMIN_PASSWORD"] == ""

    _run(tmp_path)

    values = _values(tmp_path / ".env")
    assert re.fullmatch(r"[A-Za-z0-9]{64}", values["GRAFANA_ADMIN_PASSWORD"])
    assert values["GRAFANA_URL"] == "http://127.0.0.1:3000"
    assert values["PROMETHEUS_URL"] == "http://prometheus:9090"


def test_enf26_backend_multiprocess_dir_is_a_tmpfs_emptied_at_start(
    services: dict[str, Any],
) -> None:
    assert services["backend"]["tmpfs"] == ["/tmp/prometheus-multiproc"]  # noqa: S108
    # Only the gunicorn container: Celery stays in single-process mode (shared environment).
    for name in ("worker", "beat"):
        assert "tmpfs" not in services[name], name
    assert "PROMETHEUS_MULTIPROC_DIR" not in str(services["backend"]["environment"])
    entrypoint = read(ROOT / "backend" / "docker-entrypoint.sh")
    export = entrypoint.index(
        'export PROMETHEUS_MULTIPROC_DIR="${PROMETHEUS_MULTIPROC_DIR:-/tmp/prometheus-multiproc}"'
    )
    cleanup = entrypoint.index('find "$PROMETHEUS_MULTIPROC_DIR" -mindepth 1 -delete')
    assert export < cleanup < entrypoint.index('exec "$@"')


def test_d66_make_up_adds_the_profile_only_with_monitoring() -> None:
    makefile = read(ROOT / "Makefile")
    assert "MONITORING ?= 0" in makefile
    assert "MONITORING_PROFILE := $(if $(filter 1,$(MONITORING)),--profile monitoring,)" in makefile
    assert "\t$(COMPOSE) $(MONITORING_PROFILE) up -d --build --wait --remove-orphans" in makefile
    assert (
        "\t$(COMPOSE_DEV) $(MONITORING_PROFILE) up -d --build --wait --remove-orphans" in makefile
    )
    assert "\t$(COMPOSE_DEV) --profile monitoring down --remove-orphans" in makefile


def _docker_compose(*args: str, cwd: Path) -> subprocess.CompletedProcess[str]:
    docker = shutil.which("docker")
    if docker is None:  # pragma: no cover - Docker is a documented prerequisite (and in CI)
        pytest.skip("docker introuvable")
    return subprocess.run(  # noqa: S603 - fixed arguments, test only
        [docker, "compose", "-f", "compose.yaml", *args],
        cwd=cwd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
        timeout=60,
    )


@pytest.fixture
def compose_dir(tmp_path: Path) -> Path:
    """compose.yaml with a throwaway .env (CI has none, and the real one holds secrets)."""
    shutil.copy(ROOT / "compose.yaml", tmp_path / "compose.yaml")
    shutil.copy(ROOT / ".env.example", tmp_path / ".env.example")
    _run(tmp_path)
    return tmp_path


def test_enf26_compose_config_valid_with_and_without_profile(compose_dir: Path) -> None:
    for profile in ((), ("--profile", "monitoring")):
        result = _docker_compose(*profile, "config", "-q", cwd=compose_dir)
        assert result.returncode == 0, result.stderr

    default = set(_docker_compose("config", "--services", cwd=compose_dir).stdout.split())
    monitored = set(
        _docker_compose(
            "--profile", "monitoring", "config", "--services", cwd=compose_dir
        ).stdout.split()
    )
    assert not MONITORING & default  # `make up`: no prometheus, no grafana
    assert monitored - default == MONITORING


# --- Prometheus ------------------------------------------------------------------------------


def test_enf26_prometheus_scrapes_both_services_every_15s() -> None:
    config = _yaml(PROMETHEUS / "prometheus.yml")
    assert config["global"]["scrape_interval"] == "15s"
    targets = {
        job["job_name"]: (job["metrics_path"], job["static_configs"][0]["targets"])
        for job in config["scrape_configs"]
    }
    assert targets == {
        "backend": ("/metrics", ["backend:8000"]),
        "ai-service": ("/metrics", ["ai-service:8001"]),
    }
    assert config["rule_files"] == ["/etc/prometheus/alerts.yml"]
    assert "alerting" not in config  # no Alertmanager (D-66)


def test_d66_prometheus_retention_15_days_and_1_gb() -> None:
    dockerfile = read(PROMETHEUS / "Dockerfile")
    assert '"--storage.tsdb.retention.time=15d"' in dockerfile
    assert '"--storage.tsdb.retention.size=1GB"' in dockerfile
    assert "COPY prometheus.yml alerts.yml /etc/prometheus/" in dockerfile
    assert re.search(r"^USER prometheus$", dockerfile, re.MULTILINE)


EXCLUDED_ROUTES = (
    'route!~".*/ai/.*|.*/pdf|.*/care-sheet|.*/receipt|'
    '/api/documents/\\\\{document_id\\\\}/download"'
)


def _rules() -> dict[str, dict[str, Any]]:
    groups = _yaml(PROMETHEUS / "alerts.yml")["groups"]
    return {rule["alert"]: rule for group in groups for rule in group["rules"]}


def test_enf26_alert_rules_cover_the_six_thresholds() -> None:
    rules = _rules()
    assert set(rules) == {
        "ApiReadLatencyHigh",
        "ApiWriteLatencyHigh",
        "Api5xxRateHigh",
        "AiDraftLatencyHigh",
        "DictationRatioHigh",
        "BackupTooOld",
    }
    expected = {
        "ApiReadLatencyHigh": ("ENF-11", "10m", ['method="GET"', EXCLUDED_ROUTES, "[5m]", "> 0.3"]),
        "ApiWriteLatencyHigh": (
            "ENF-12",
            "10m",
            ['method=~"POST|PUT|PATCH|DELETE"', EXCLUDED_ROUTES, "[5m]", "> 0.5"],
        ),
        "Api5xxRateHigh": (
            "ENF-26",
            "5m",
            ['service="backend",status_class="5xx"', "[5m]", "> 0.01", ">= 1/60"],
        ),
        "AiDraftLatencyHigh": (
            "IA-06",
            None,
            ['medicab_ai_call_duration_seconds_bucket{function="soap_draft"}', "[1h]", "> 20"],
        ),
        "DictationRatioHigh": (
            "IA-10",
            None,
            ["medicab_ai_transcription_ratio_bucket", "[1h]", "> 1.5"],
        ),
        "BackupTooOld": (
            "ENF-24",
            None,
            ["time() - medicab_backup_last_success_timestamp_seconds", "> 26 * 3600"],
        ),
    }
    for name, (requirement, duration, parts) in expected.items():
        rule = rules[name]
        assert rule["labels"]["requirement"] == requirement, name
        assert rule.get("for") == duration, name
        for part in parts:
            assert part in rule["expr"], (name, part)
        if "histogram_quantile" in rule["expr"]:
            assert "histogram_quantile(0.95," in rule["expr"], name
        summary = rule["annotations"]["summary"]
        assert re.search(r"[éèàùç’]| la | des | de ", summary), (name, summary)  # French


# --- Grafana ---------------------------------------------------------------------------------


def test_enf26_grafana_provisioning_is_valid() -> None:
    datasource = _yaml(GRAFANA / "provisioning" / "datasources" / "prometheus.yml")
    [source] = datasource["datasources"]
    assert source["type"] == "prometheus"
    assert source["url"] == "http://prometheus:9090"
    assert source["editable"] is False
    provider = _yaml(GRAFANA / "provisioning" / "dashboards" / "medicab.yml")
    [dashboards] = provider["providers"]
    assert dashboards["folder"] == "MediCAB"
    assert dashboards["allowUiUpdates"] is False
    assert dashboards["disableDeletion"] is True
    dockerfile = read(GRAFANA / "Dockerfile")
    assert "COPY provisioning/ /etc/grafana/provisioning/" in dockerfile
    assert f"COPY dashboards/ {dashboards['options']['path']}/" in dockerfile

    dashboard = json.loads(read(DASHBOARD))
    assert dashboard["title"] == "MediCAB — Exploitation"
    assert dashboard["editable"] is False
    panels = dashboard["panels"]
    for panel in panels:
        assert panel["datasource"]["uid"] == source["uid"], panel["title"]

    def panel(metric: str) -> dict[str, Any]:
        found = [p for p in panels if any(metric in t["expr"] for t in p["targets"])]
        assert found, metric
        return found[0]

    def threshold(p: dict[str, Any]) -> float:
        steps = p["fieldConfig"]["defaults"]["thresholds"]["steps"]
        assert p["fieldConfig"]["defaults"]["custom"]["thresholdsStyle"] == {"mode": "line"}
        return float(steps[-1]["value"])

    reads = next(p for p in panels if 'method="GET"' in p["targets"][0]["expr"])
    writes = next(p for p in panels if "POST|PUT|PATCH|DELETE" in p["targets"][0]["expr"])
    errors = next(p for p in panels if 'status_class="5xx"' in p["targets"][0]["expr"])
    # Same ENF-11 exclusion as the alert rules: the panels must not drift from them.
    assert EXCLUDED_ROUTES in reads["targets"][0]["expr"]
    assert EXCLUDED_ROUTES in writes["targets"][0]["expr"]
    assert threshold(reads) == 0.3
    assert threshold(writes) == 0.5
    assert threshold(errors) == 0.01
    assert threshold(panel('medicab_ai_call_duration_seconds_bucket{function="soap_draft"}')) == 20
    assert threshold(panel("medicab_ai_transcription_ratio_bucket")) == 1.5
    assert threshold(panel("medicab_backup_last_success_timestamp_seconds")) == 26 * 3600
    panel("medicab_http_requests_total")
    panel("medicab_ai_calls_total")
    auc = panel("medicab_noshow_model_auc")
    assert any("medicab_noshow_model_baseline_auc" in t["expr"] for t in auc["targets"])
    panel("medicab_noshow_model_trained_timestamp_seconds")
    panel("medicab_appointments_today")
    panel("medicab_patients_waiting")
    assert panel('ALERTS{alertstate="firing"}')["title"] == "Alertes actives"
    for p in panels:  # French titles
        assert not re.search(r"\b(Requests|Latency|Errors|Backup|Active)\b", p["title"]), p
