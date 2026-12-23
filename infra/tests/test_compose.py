"""Static checks of the Compose stack (T-05, T-56): ENF-22, D-28, D-29, D-30, D-58, IA-01,
IA-05, OBJ-08, EF-66."""

import re
from typing import Any

import pytest
import yaml

from conftest import ROOT

EXPECTED_SERVICES = {
    "nginx",
    "backend",
    "worker",  # Celery, T-56 (D-30)
    "beat",  # Celery, T-56 (D-30)
    "postgres",
    "redis",
    "ai-service",
    "mailpit",
    "ollama",
    "prometheus",  # supervision, profile `monitoring` (T-64, D-66)
    "grafana",  # supervision, profile `monitoring` (T-64, D-66)
}
CELERY_SERVICES = ("worker", "beat")
PROFILE_SERVICES = {"ollama", "prometheus", "grafana"}
DEFAULT_SERVICES = EXPECTED_SERVICES - PROFILE_SERVICES


def _networks(service: dict[str, Any]) -> set[str]:
    networks = service.get("networks", [])
    return set(networks if isinstance(networks, list) else networks.keys())


def test_obj08_stack_defines_every_service_of_the_architecture(services: dict[str, Any]) -> None:
    assert set(services) == EXPECTED_SERVICES


@pytest.mark.parametrize("variant", ["compose", "compose_dev"])
def test_enf22_every_service_has_healthcheck_and_restart_unless_stopped(
    variant: str, request: pytest.FixtureRequest
) -> None:
    stack = request.getfixturevalue(variant)
    for name, service in stack["services"].items():
        assert service.get("restart") == "unless-stopped", name
        assert service.get("healthcheck", {}).get("test"), name


def test_d28_only_nginx_and_mailpit_publish_ports(services: dict[str, Any]) -> None:
    published = {name for name, service in services.items() if service.get("ports")}
    # D-66 amends D-28: Grafana is the only addition, on 127.0.0.1 and under its profile only.
    assert published == {"nginx", "mailpit", "grafana"}
    assert services["grafana"]["profiles"] == ["monitoring"]
    assert services["grafana"]["ports"] == ["127.0.0.1:3000:3000"]
    default = {n for n, s in services.items() if s.get("ports") and "profiles" not in s}
    assert default == {"nginx", "mailpit"}
    assert sorted(services["nginx"]["ports"]) == ["443:443", "80:80"]


def test_d28_mailpit_ui_bound_to_localhost_only(services: dict[str, Any]) -> None:
    assert services["mailpit"]["ports"] == ["127.0.0.1:8025:8025"]


def test_d28_dev_override_publishes_nothing_more(compose_dev: dict[str, Any]) -> None:
    published = {n for n, s in compose_dev["services"].items() if s.get("ports")}
    assert published == {"nginx", "mailpit", "grafana"}  # Grafana: profile only (D-66)
    assert compose_dev["services"]["grafana"]["ports"] == ["127.0.0.1:3000:3000"]


def test_d29_ai_service_publishes_no_port_and_has_host_gateway(services: dict[str, Any]) -> None:
    ai = services["ai-service"]
    assert "ports" not in ai
    assert ai["extra_hosts"] == ["host.docker.internal:host-gateway"]
    assert ai["environment"]["OLLAMA_BASE_URL"].endswith("http://host.docker.internal:11434}")
    assert ai["environment"]["OLLAMA_MODEL"].endswith("ministral-3:3b}")


def test_d29_ai_service_on_internal_and_egress_networks(compose: dict[str, Any]) -> None:
    services = compose["services"]
    # `metrics` (T-64, D-66): internal too, scraped by Prometheus only.
    assert _networks(services["ai-service"]) == {"internal", "ai-egress", "metrics"}
    assert compose["networks"]["internal"] == {"internal": True}
    assert not compose["networks"]["ai-egress"].get("internal", False)
    # Nobody else shares the egress network, except the optional Ollama container.
    on_egress = {n for n, s in services.items() if "ai-egress" in _networks(s)}
    assert on_egress == {"ai-service", "ollama"}


def test_d28_network_membership(services: dict[str, Any]) -> None:
    assert _networks(services["nginx"]) == {"public", "internal"}
    assert _networks(services["mailpit"]) == {"public", "internal"}
    for name in ("worker", "beat", "postgres", "redis"):
        assert _networks(services[name]) == {"internal"}, name
    # T-64 (D-66): the backend is also scraped by Prometheus on the internal `metrics` network.
    assert _networks(services["backend"]) == {"internal", "metrics"}


def test_d29_ollama_container_only_under_profile(services: dict[str, Any]) -> None:
    assert services["ollama"]["profiles"] == ["ollama"]
    for name in DEFAULT_SERVICES:
        assert "profiles" not in services[name], name


def test_d29_ai_service_health_does_not_depend_on_ollama(services: dict[str, Any]) -> None:
    ai = services["ai-service"]
    assert "depends_on" not in ai
    assert "8001/health" in " ".join(ai["healthcheck"]["test"])
    for name in DEFAULT_SERVICES:
        assert "ollama" not in services[name].get("depends_on", {}), name


def test_ia05_ai_service_gets_no_database_or_django_secret(services: dict[str, Any]) -> None:
    ai = services["ai-service"]
    assert "env_file" not in ai
    assert set(ai["environment"]) == {
        "AI_SERVICE_TOKEN",
        "OLLAMA_BASE_URL",
        "OLLAMA_MODEL",
        "OLLAMA_READ_TIMEOUT",
        "AI_DRAFT_TIMEOUT",
        "AI_DEVICE",
        "WHISPER_MODEL",
    }


def test_enf08_postgres_gets_only_its_own_settings(services: dict[str, Any]) -> None:
    postgres = services["postgres"]
    assert "env_file" not in postgres
    assert set(postgres["environment"]) == {"POSTGRES_DB", "POSTGRES_USER", "POSTGRES_PASSWORD"}


def test_enf10_backend_runs_prod_settings_and_dev_override_runs_dev(
    services: dict[str, Any], compose_dev: dict[str, Any]
) -> None:
    backend = services["backend"]
    # `environment` overrides `env_file`, whose example value is config.settings.dev.
    assert backend["environment"]["DJANGO_SETTINGS_MODULE"] == "config.settings.prod"
    assert "gunicorn" not in str(backend.get("command", ""))  # gunicorn is the image CMD
    dev_backend = compose_dev["services"]["backend"]
    assert dev_backend["environment"]["DJANGO_SETTINGS_MODULE"] == "config.settings.dev"


def test_dod_backend_gunicorn_starts_without_control_socket_error() -> None:
    # gunicorn ≥ 27 opens a control socket in $HOME/.gunicorn by default; the app user's home
    # (/app) belongs to root, so the socket fails with « Permission denied » in the server log
    # (DoD: no errors in server logs). The control interface is not used: it is turned off.
    dockerfile = (ROOT / "backend" / "Dockerfile").read_text(encoding="utf-8")
    cmd = re.search(r'^CMD \[("gunicorn".*?)\]$', dockerfile, re.MULTILINE | re.DOTALL)
    assert cmd is not None
    assert '"--no-control-socket"' in cmd.group(1)


@pytest.mark.parametrize("name", CELERY_SERVICES)
def test_ef66_celery_services_run_the_backend_image_and_settings(
    services: dict[str, Any], compose_dev: dict[str, Any], name: str
) -> None:
    celery, backend = services[name], services["backend"]
    assert celery["image"] == backend["image"] == "medicab/backend:local"
    assert celery["environment"] == backend["environment"]
    assert celery["environment"]["CELERY_BROKER_URL"] == "redis://redis:6379/1"
    assert celery["env_file"] == backend["env_file"]
    assert "ports" not in celery
    # celery is the entrypoint: collectstatic and migrate run once, in the backend.
    assert celery["entrypoint"] == ["celery", "-A", "config"]
    assert celery["command"][0] == name
    dev = compose_dev["services"][name]
    assert dev["environment"]["DJANGO_SETTINGS_MODULE"] == "config.settings.dev"


@pytest.mark.parametrize("name", CELERY_SERVICES)
def test_ef66_celery_services_wait_for_migrated_backend_and_broker(
    services: dict[str, Any], name: str
) -> None:
    depends = services[name]["depends_on"]
    for dependency in ("backend", "redis"):
        assert depends[dependency]["condition"] == "service_healthy", dependency


def test_ef66_worker_waits_for_mailpit_and_beat_keeps_state_in_tmp(
    services: dict[str, Any],
) -> None:
    assert services["worker"]["depends_on"]["mailpit"]["condition"] == "service_healthy"
    assert "inspect ping" in " ".join(services["worker"]["healthcheck"]["test"])
    beat = services["beat"]["command"]
    assert beat[beat.index("--schedule") + 1].startswith("/tmp/")  # noqa: S108 - beat state, not a secret


def test_enf22_backend_health_uses_allowed_host_and_api_health(services: dict[str, Any]) -> None:
    test = " ".join(services["backend"]["healthcheck"]["test"])
    assert "http://localhost:8000/api/health" in test


def test_enf22_startup_order_waits_for_healthy_dependencies(services: dict[str, Any]) -> None:
    assert services["nginx"]["depends_on"]["backend"]["condition"] == "service_healthy"
    for dependency in ("postgres", "redis"):
        assert services["backend"]["depends_on"][dependency]["condition"] == "service_healthy"


def test_d27_nginx_mounts_mkcert_folder_read_only(services: dict[str, Any]) -> None:
    assert "./infra/certs:/etc/nginx/mkcert:ro" in services["nginx"]["volumes"]


def test_obj08_secrets_are_required_from_env(services: dict[str, Any]) -> None:
    assert ":?" in services["postgres"]["environment"]["POSTGRES_PASSWORD"]
    assert ":?" in services["ai-service"]["environment"]["AI_SERVICE_TOKEN"]


@pytest.mark.parametrize("name", ["postgres", "redis", "mailpit", "prometheus", "grafana"])
def test_d58_third_party_images_are_built_from_a_pinned_tag(
    services: dict[str, Any], name: str
) -> None:
    """D-58 (T-50): rebuilt with the OS fixes like our images, so CI can scan them strictly."""
    service = services[name]
    assert service["image"] == f"medicab/{name}:local"
    build = service["build"]
    assert (build if isinstance(build, str) else build["context"]).endswith(f"infra/{name}")
    dockerfile = (ROOT / "infra" / name / "Dockerfile").read_text(encoding="utf-8")
    base = re.search(r"^FROM (\S+)$", dockerfile, re.MULTILINE)
    assert base, name
    # A patch-level tag: a floating tag (16-alpine, latest) would change under the scan.
    assert re.search(r":v?\d+\.\d+\.\d+", base.group(1)) or re.search(
        r":\d+\.\d+-alpine\d", base.group(1)
    ), base.group(1)


def test_d58_postgres_runs_as_postgres_without_gosu() -> None:
    """gosu (a Go binary with stdlib CVEs, D-58) only drops root at start: removed, and the
    container runs as the postgres user, so the entrypoint never needs it."""
    dockerfile = (ROOT / "infra" / "postgres" / "Dockerfile").read_text(encoding="utf-8")
    assert "rm -f /usr/local/bin/gosu" in dockerfile
    assert re.search(r"^USER postgres$", dockerfile, re.MULTILINE)


# T-51 / D-59: one `make up`, CUDA when an NVIDIA GPU is present, CPU otherwise.
GPU_OVERRIDE = ROOT / "infra" / "compose" / "gpu.yml"


def _gpu_override() -> dict[str, Any]:
    data: dict[str, Any] = yaml.safe_load(GPU_OVERRIDE.read_text(encoding="utf-8"))
    return data


def test_ia10_base_compose_is_cpu_only(
    compose: dict[str, Any], compose_dev: dict[str, Any]
) -> None:
    for stack in (compose, compose_dev):
        text = yaml.safe_dump(stack)
        assert "nvidia" not in text
        assert "ENABLE_CUDA" not in text
        for service in stack["services"].values():
            assert "devices" not in service.get("deploy", {}).get("resources", {}).get(
                "reservations", {}
            )


def test_ia10_ai_service_device_auto_and_model_volume(services: dict[str, Any]) -> None:
    ai = services["ai-service"]
    assert ai["environment"]["AI_DEVICE"] == "${AI_DEVICE:-auto}"
    assert "whisper-models:/models" in ai["volumes"]


def test_ia10_gpu_override_reserves_nvidia_and_builds_with_cuda() -> None:
    override = _gpu_override()
    assert set(override["services"]) == {"ai-service"}
    ai = override["services"]["ai-service"]
    assert ai["build"]["args"]["ENABLE_CUDA"] == "1"
    [device] = ai["deploy"]["resources"]["reservations"]["devices"]
    assert device == {"driver": "nvidia", "count": "all", "capabilities": ["gpu"]}
    # Only the GPU: no port, network or environment change (D-28, D-29).
    assert set(ai) == {"build", "deploy"}


def test_ia10_make_adds_gpu_override_only_when_nvidia_smi_works() -> None:
    makefile = (ROOT / "Makefile").read_text(encoding="utf-8")
    assert re.search(
        r"GPU := \$\(shell nvidia-smi -L >/dev/null 2>&1 && echo 1 \|\| echo 0\)", makefile
    )
    assert "GPU_COMPOSE := $(if $(filter 1,$(GPU)),-f infra/compose/gpu.yml,)" in makefile
    assert "COMPOSE := docker compose -f compose.yaml $(GPU_COMPOSE)" in makefile
    assert (
        "COMPOSE_DEV := docker compose -f compose.yaml -f infra/compose/dev.yml $(GPU_COMPOSE)"
        in makefile
    )


def test_ia10_ai_service_image_is_cpu_unless_enable_cuda() -> None:
    dockerfile = (ROOT / "ai-service" / "Dockerfile").read_text(encoding="utf-8")
    assert "ARG ENABLE_CUDA=0" in dockerfile
    assert (
        'if [ "$ENABLE_CUDA" = "1" ]; then pip install -r requirements-cuda.txt; fi' in dockerfile
    )
    assert "chown -R medicab /models" in dockerfile


def test_d64_ollama_container_can_run_the_default_model(services: dict[str, Any]) -> None:
    """ministral-3 (default model, D-64) needs Ollama 0.13.1 or later."""
    tag = services["ollama"]["image"].split(":")[-1]
    assert tuple(int(part) for part in tag.split(".")) >= (0, 13, 1)


def test_ef56_stack_gives_the_release_version_to_the_health_page(services: dict[str, Any]) -> None:
    # Defect R-01: without APP_VERSION the page showed the code's default, 0.1.0.
    version = services["backend"]["environment"]["APP_VERSION"]
    assert re.fullmatch(r"\d+\.\d+\.\d+", version)
    assert version != "0.1.0"
