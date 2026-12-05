"""Static checks of the Compose stack (T-05): ENF-22, D-28, D-29, D-58, IA-01, IA-05, OBJ-08."""

import re
from typing import Any

import pytest

from conftest import ROOT

EXPECTED_SERVICES = {"nginx", "backend", "postgres", "redis", "ai-service", "mailpit", "ollama"}
DEFAULT_SERVICES = EXPECTED_SERVICES - {"ollama"}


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
    assert published == {"nginx", "mailpit"}
    assert sorted(services["nginx"]["ports"]) == ["443:443", "80:80"]


def test_d28_mailpit_ui_bound_to_localhost_only(services: dict[str, Any]) -> None:
    assert services["mailpit"]["ports"] == ["127.0.0.1:8025:8025"]


def test_d28_dev_override_publishes_nothing_more(compose_dev: dict[str, Any]) -> None:
    published = {n for n, s in compose_dev["services"].items() if s.get("ports")}
    assert published == {"nginx", "mailpit"}


def test_d29_ai_service_publishes_no_port_and_has_host_gateway(services: dict[str, Any]) -> None:
    ai = services["ai-service"]
    assert "ports" not in ai
    assert ai["extra_hosts"] == ["host.docker.internal:host-gateway"]
    assert ai["environment"]["OLLAMA_BASE_URL"].endswith("http://host.docker.internal:11434}")
    assert ai["environment"]["OLLAMA_MODEL"].endswith("qwen2.5:7b}")


def test_d29_ai_service_on_internal_and_egress_networks(compose: dict[str, Any]) -> None:
    services = compose["services"]
    assert _networks(services["ai-service"]) == {"internal", "ai-egress"}
    assert compose["networks"]["internal"] == {"internal": True}
    assert not compose["networks"]["ai-egress"].get("internal", False)
    # Nobody else shares the egress network, except the optional Ollama container.
    on_egress = {n for n, s in services.items() if "ai-egress" in _networks(s)}
    assert on_egress == {"ai-service", "ollama"}


def test_d28_network_membership(services: dict[str, Any]) -> None:
    assert _networks(services["nginx"]) == {"public", "internal"}
    assert _networks(services["mailpit"]) == {"public", "internal"}
    for name in ("backend", "postgres", "redis"):
        assert _networks(services[name]) == {"internal"}, name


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


@pytest.mark.parametrize("name", ["postgres", "redis", "mailpit"])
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
