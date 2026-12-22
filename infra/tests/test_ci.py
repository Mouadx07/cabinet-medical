"""Static checks of the CI pipeline (T-06, cahier §12.3): CA-07, ENF-08, ENF-09, ENF-29."""

import datetime
import re
from typing import Any

import pytest

from conftest import ROOT, _load, read

WORKFLOW = ROOT / ".github" / "workflows" / "ci.yml"
MAKEFILE = ROOT / "Makefile"
# D-38 / D-58: postgres, redis and mailpit are wrapped, rebuilt with OS fixes and scanned.
THIRD_PARTY = ("postgres", "redis", "mailpit")
# T-64 (D-66): the supervision images of the `monitoring` profile, built and scanned the same way.
SUPERVISION = ("prometheus", "grafana")


@pytest.fixture(scope="module")
def workflow() -> dict[str, Any]:
    return _load(WORKFLOW)


@pytest.fixture(scope="module")
def jobs(workflow: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = workflow["jobs"]
    return result


def _runs(job: dict[str, Any]) -> str:
    """Every shell command of a job, joined."""
    return "\n".join(step.get("run", "") for step in job["steps"])


def _uses(job: dict[str, Any]) -> list[str]:
    return [step["uses"] for step in job["steps"] if "uses" in step]


def test_ca07_ci_runs_on_every_pull_request(workflow: dict[str, Any]) -> None:
    # PyYAML reads the bare key `on` as the boolean True.
    triggers = workflow.get("on", workflow.get(True))
    assert "pull_request" in triggers
    assert triggers["pull_request"] is None  # every target branch
    assert set(triggers["push"]["branches"]) >= {"main", "v2"}


def test_ca07_ci_has_the_six_stages_of_the_pipeline(jobs: dict[str, Any]) -> None:
    assert set(jobs) == {"lint", "test", "api-contract", "security", "docker", "e2e"}


def test_ca07_ci_runs_lint_and_every_test_suite(jobs: dict[str, Any]) -> None:
    assert "make lint" in _runs(jobs["lint"])
    assert "make test" in _runs(jobs["test"])
    assert "make e2e" in _runs(jobs["e2e"])
    assert "make up" in _runs(jobs["e2e"])


def test_enf28_coverage_gates_are_enforced_by_make_test() -> None:
    for pyproject in ("backend/pyproject.toml", "ai-service/pyproject.toml"):
        assert "--cov-fail-under=80" in read(ROOT / pyproject), pyproject
    angular = read(ROOT / "frontend" / "angular.json")
    assert re.search(r'"lines":\s*70', angular)


def test_enf29_ci_fails_when_api_client_drifts(jobs: dict[str, Any]) -> None:
    assert "make api-client-check" in _runs(jobs["api-contract"])


def test_enf29_make_check_includes_api_client_drift() -> None:
    makefile = read(MAKEFILE)
    check = re.search(r"^check:([^#\n]*)", makefile, re.MULTILINE)
    assert check is not None
    assert "api-client-check" in check.group(1).split()


def test_enf08_ci_scans_the_full_history_with_gitleaks(jobs: dict[str, Any]) -> None:
    security = jobs["security"]
    checkout = next(
        s for s in security["steps"] if s.get("uses", "").startswith("actions/checkout")
    )
    assert checkout["with"]["fetch-depth"] == 0
    assert '$GITLEAKS_IMAGE" git /repo' in _runs(security)


def test_enf09_ci_fails_on_high_or_critical_vulnerabilities(jobs: dict[str, Any]) -> None:
    security = _runs(jobs["security"])
    for requirements in ("backend", "ai-service", "e2e"):
        assert re.search(rf"pip-audit --strict -r {requirements}/requirements", security)
    assert "npm audit --audit-level=high" in security
    assert "fs --scanners vuln --severity HIGH,CRITICAL --exit-code 1" in security
    images = _runs(jobs["docker"])
    assert "--severity HIGH,CRITICAL" in images
    assert "--exit-code 1" in images
    for image in ("nginx", "backend", "ai-service", *THIRD_PARTY, *SUPERVISION):
        assert f"medicab/{image}:local" in images


# D-67: the only pip-audit exception, temporary. Pillow CVE-2026-137940 has no fixed release.
PIP_AUDIT_EXCEPTION = "--ignore-vuln GHSA-rr9w-vmjp-9cg9"
PIP_AUDIT_EXCEPTION_EXPIRES = datetime.date(2027, 1, 31)


def test_enf09_d67_pip_audit_exception_is_narrow_and_expires(jobs: dict[str, Any]) -> None:
    security = _runs(jobs["security"])
    audits = [line.strip() for line in security.splitlines() if "pip-audit --strict" in line]
    assert len(audits) == 3
    # One advisory, backend only: every other finding still fails the build.
    assert security.count("--ignore-vuln") == 1
    assert security.count("--ignore-") == 1
    assert f"pip-audit --strict -r backend/requirements-dev.txt {PIP_AUDIT_EXCEPTION}" in audits
    assert datetime.datetime.now(datetime.UTC).date() <= PIP_AUDIT_EXCEPTION_EXPIRES, (
        "D-67 a expiré : vérifiez si Pillow corrige CVE-2026-137940, montez la version "
        "et retirez --ignore-vuln du pip-audit backend, ou renouvelez D-67."
    )


DOCKERFILES = {
    "backend": ROOT / "backend" / "Dockerfile",
    "ai-service": ROOT / "ai-service" / "Dockerfile",
    "nginx": ROOT / "frontend" / "Dockerfile",
    # D-58: the third-party images are rebuilt with the OS fixes too, then scanned.
    **{name: ROOT / "infra" / name / "Dockerfile" for name in (*THIRD_PARTY, *SUPERVISION)},
}


def test_enf09_image_build_refreshes_os_fixes_despite_the_layer_cache(
    jobs: dict[str, Any],
) -> None:
    # The `type=gha` layer cache replays an old `apt-get upgrade` / `apk upgrade` layer, so a
    # fix published since (e.g. Debian OpenSSL 3.5.10) never reached the image and Trivy
    # failed. A dated build argument declared before the upgrade invalidates it once a day.
    assert re.search(
        r"\$COMPOSE_CI build --build-arg OS_PATCH_DATE=\$\(date -u \+%F\)",
        _runs(jobs["docker"]),
    )
    for name, path in DOCKERFILES.items():
        lines = read(path).splitlines()
        upgrade = next(
            i
            for i, line in enumerate(lines)
            if not line.lstrip().startswith("#") and re.search(r"(apt-get|apk) upgrade", line)
        )
        declared = [i for i, line in enumerate(lines) if line.strip() == "ARG OS_PATCH_DATE"]
        assert declared, name
        # In the stage of the upgrade, before its RUN.
        run = max(i for i in range(upgrade + 1) if lines[i].startswith("RUN"))
        stage = max(i for i in range(run + 1) if lines[i].startswith("FROM"))
        assert any(stage < i < run for i in declared), name


def test_d38_ignore_unfixed_only_on_the_image_scan(jobs: dict[str, Any]) -> None:
    # D-38: unfixed findings are tolerated on our images only; every other scan stays strict.
    assert "--ignore-unfixed" in _runs(jobs["docker"])
    for name, job in jobs.items():
        if name != "docker":
            assert "--ignore-unfixed" not in _runs(job), name


def test_ca07_ci_creates_env_before_any_compose_command(jobs: dict[str, Any]) -> None:
    # compose.yaml interpolates ${POSTGRES_PASSWORD:?} and ${AI_SERVICE_TOKEN:?} for every
    # command (build included) and the CI checkout has no .env (gitignored).
    for name in ("docker", "e2e"):
        runs = [step.get("run", "") for step in jobs[name]["steps"]]
        first_compose = next(
            i for i, run in enumerate(runs) if "$COMPOSE_CI" in run or "make up" in run
        )
        assert any("make env" in run or "make up" in run for run in runs[: first_compose + 1]), name


def test_enf09_ci_pins_actions_and_tools_to_versions(
    workflow: dict[str, Any], jobs: dict[str, Any]
) -> None:
    for name, job in jobs.items():
        for action in _uses(job):
            assert re.fullmatch(r"[\w.-]+/[\w.-]+@v\d+(\.\d+)*", action), (name, action)
    env = workflow["env"]
    assert re.search(r":v?\d+\.\d+\.\d+$", env["GITLEAKS_IMAGE"])
    assert re.search(r":\d+\.\d+\.\d+$", env["TRIVY_IMAGE"])


def test_enf08_ci_token_is_read_only(workflow: dict[str, Any], jobs: dict[str, Any]) -> None:
    assert workflow["permissions"] == {"contents": "read"}
    assert all("permissions" not in job for job in jobs.values())


def test_ca07_ci_caches_dependencies(jobs: dict[str, Any]) -> None:
    for name in ("lint", "test", "api-contract"):
        setups = [s for s in jobs[name]["steps"] if s.get("uses", "").startswith("actions/setup-")]
        assert {s["with"].get("cache") for s in setups} == {"pip", "npm"}, name


def test_d28_ci_compose_override_adds_only_build_cache() -> None:
    override = _load(ROOT / "infra" / "compose" / "ci.yml")
    assert set(override) == {"services"}
    for name, service in override["services"].items():
        assert set(service) == {"build"}, name
        assert set(service["build"]) == {"cache_from", "cache_to"}, name
