"""T-58 (cahier §8.3, CA-11): the k6 and Lighthouse CI thresholds are the cahier's values.

The thresholds themselves are proved at run time by the exit codes of `make perf` (k6) and
`make lighthouse` (`lhci assert`); these tests keep them from drifting from ENF-11 to ENF-17.
"""

import json
import re
from typing import Any

import pytest

from conftest import ROOT, _load, read

LOAD = ROOT / "e2e" / "perf" / "load.js"
LIGHTHOUSERC = ROOT / "e2e" / "perf" / "lighthouserc.json"
SEED_PERF = ROOT / "backend" / "common" / "seed_perf.py"
PERF_COMPOSE = ROOT / "infra" / "compose" / "perf.yml"
WORKFLOW = ROOT / ".github" / "workflows" / "ci.yml"


def _threshold(metric: str) -> list[str]:
    """The rules of one k6 threshold, as written in options.thresholds."""
    found = re.search(rf"^\s*'?{re.escape(metric)}'?: \[([^\]]*)\]", read(LOAD), re.MULTILINE)
    assert found, f"seuil k6 absent : {metric}"
    return re.findall(r"'([^']+)'", found.group(1))


@pytest.fixture(scope="module")
def assertions() -> dict[str, Any]:
    config: dict[str, Any] = json.loads(read(LIGHTHOUSERC))
    result: dict[str, Any] = config["ci"]["assert"]["assertions"]
    return result


def test_enf11_k6_read_p95_threshold_is_300ms() -> None:
    assert _threshold("http_req_duration{kind:read}") == ["p(95)<300"]


def test_enf12_k6_write_p95_threshold_is_500ms() -> None:
    assert _threshold("http_req_duration{kind:write}") == ["p(95)<500"]


def test_enf13_k6_lcp_p95_threshold_is_2500ms() -> None:
    assert _threshold("browser_web_vital_lcp") == ["p(95)<2500"]


def test_enf14_k6_navigation_p95_threshold_is_300ms_over_30_navigations() -> None:
    """D-63: from the click to the new screen shown (its data may still load behind a
    skeleton); the time until its data is shown is measured too, for the report."""
    assert _threshold("screen_shown_ms") == ["p(95)<300"]
    assert _threshold("navigations") == ["count>=30"]


def test_enf16_k6_pdf_p95_threshold_is_2000ms() -> None:
    assert _threshold("http_req_duration{kind:pdf}") == ["p(95)<2000"]


def test_ca11_k6_runs_20_api_users_and_fails_on_errors() -> None:
    source = read(LOAD)

    assert re.search(r"api: \{ executor: 'constant-vus', exec: 'api', vus: 20,", source)
    assert _threshold("http_req_failed{scenario:api}") == ["rate<0.01"]


def test_ca11_perf_seed_volumes_are_the_cahier_dataset() -> None:
    source = read(SEED_PERF)

    assert re.search(r"^PATIENTS = 10_000$", source, re.MULTILINE)
    assert re.search(r"^APPOINTMENTS = 50_000$", source, re.MULTILINE)
    assert re.search(r"^CONSULTATIONS = 30_000$", source, re.MULTILINE)


def test_enf17_lighthouse_minimum_scores_90_95_95(assertions: dict[str, Any]) -> None:
    expected = {
        "categories:performance": 0.9,
        "categories:accessibility": 0.95,
        "categories:best-practices": 0.95,
    }
    for category, score in expected.items():
        level, options = assertions[category]
        assert level == "error"
        assert options == {"minScore": score, "aggregationMethod": "median-run"}


def test_enf17_lighthouse_takes_the_median_of_three_desktop_runs() -> None:
    collect = json.loads(read(LIGHTHOUSERC))["ci"]["collect"]

    assert collect["numberOfRuns"] == 3
    assert collect["settings"]["preset"] == "desktop"


def test_enf17_ci_runs_lighthouse_on_main_and_pull_requests() -> None:
    steps = _load(WORKFLOW)["jobs"]["e2e"]["steps"]
    step = next(s for s in steps if s.get("name", "").startswith("Lighthouse CI"))

    assert "make lighthouse" in step["run"]
    assert step["if"] == "github.ref == 'refs/heads/main' || github.event_name == 'pull_request'"


def test_ca11_perf_stack_uses_its_own_database_volume() -> None:
    postgres = _load(PERF_COMPOSE)["services"]["postgres"]

    assert "pgdata_perf:/var/lib/postgresql/data" in postgres["volumes"]
    assert not any(v.startswith("pgdata:") for v in postgres["volumes"])
