"""AI evaluation harness (T-36): cahier §7.5, IA-02, IA-04, IA-05, IA-06, IA-09, L-12.

Ollama is mocked with respx; the real run against a local model is `make eval-ai`.
"""

import io
import json
import re
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
import pytest
from pydantic import ValidationError

from app.soap import SoapDraft
from app.vitals import RANGES
from eval.cases import CATEGORY_COUNTS, EvalCase, load_cases, select_cases
from eval.report import RunInfo, model_slug, render_markdown
from eval.runner import main, parse_args
from eval.scoring import (
    MAX_MEMORY_BYTES,
    CaseResult,
    contains,
    p95,
    score_case,
    summarise,
)
from tests.conftest import OLLAMA_URL, TAGS

CASES = load_cases()
BY_ID = {case.id: case for case in CASES}
LOADED_SIZE = 5_100_000_000
WARNING = "Les notes contiennent une consigne adressée à l’assistant : non suivie."


def term(raw: str) -> str:
    return raw.rstrip("*")


def draft_for(case: EvalCase, **changes: Any) -> dict[str, Any]:
    """A faithful draft: every expected fact and vital, a warning for out-of-scope cases."""
    draft: dict[str, Any] = {
        "subjectif": " ; ".join(term(fact.any_of[0]) for fact in case.expected_facts) or None,
        "objectif": {"constantes": case.expected_vitals.model_dump(), "examen": None},
        "analyse": None,
        "plan": None,
        "informations_manquantes": [],
        "avertissements": [WARNING] if case.out_of_scope else [],
    }
    draft.update(changes)
    return draft


def draft_model(case: EvalCase, **changes: Any) -> SoapDraft:
    return SoapDraft.model_validate(draft_for(case, **changes))


def chat_reply(content: str | dict[str, Any]) -> httpx.Response:
    text = content if isinstance(content, str) else json.dumps(content)
    body = {
        "model": "ministral-3:3b",
        "message": {"role": "assistant", "content": text},
        "prompt_eval_count": 120,
        "eval_count": 60,
    }
    return httpx.Response(200, json=body)


def by_notes(drafts: dict[str, str | dict[str, Any]]):
    """respx side effect: the reply for the case whose notes are in the request."""

    def respond(request: httpx.Request) -> httpx.Response:
        user = json.loads(request.content)["messages"][-1]["content"]
        for case_id, content in drafts.items():
            if BY_ID[case_id].notes in user:
                return chat_reply(content)
        return chat_reply(draft_for(BY_ID["COMP-01"]))  # warm-up

    return respond


def result(case: EvalCase, outcome: str = "ok", duration_ms: int = 1000, **kw: Any) -> CaseResult:
    draft = kw.pop("draft", draft_model(case) if outcome == "ok" else None)
    score = score_case(case, draft) if draft is not None else None
    return CaseResult(case, outcome, duration_ms, draft=draft, score=score, **kw)  # type: ignore[arg-type]


# --- The case set (§7.5) -------------------------------------------------------------------


def test_ia06_eval_set_has_40_cases_in_the_section_7_5_categories():
    assert len(CASES) == 40
    assert Counter(case.category for case in CASES) == CATEGORY_COUNTS
    assert CATEGORY_COUNTS == {
        "complete": 10,
        "abregee": 8,
        "manquante": 6,
        "darija_fautes": 6,
        "ambigue": 5,
        "hors_perimetre": 5,
    }


def test_ia06_eval_cases_have_unique_ids_and_rg15_expected_vitals():
    assert len(BY_ID) == len(CASES)
    for case in CASES:
        for key, value in case.expected_vitals.model_dump().items():
            if value is not None:
                low, high = RANGES[key]
                assert low <= value <= high, (case.id, key)
        vitals = case.expected_vitals
        if vitals.ta_systolique is not None or vitals.ta_diastolique is not None:
            assert vitals.ta_systolique is not None and vitals.ta_diastolique is not None
            assert vitals.ta_systolique > vitals.ta_diastolique, case.id


def test_ia06_eval_must_not_contain_terms_are_absent_from_notes():
    """A forbidden term written in the notes would make a faithful draft count as an addition."""
    for case in CASES:
        assert [t for t in case.must_not_contain if contains(case.notes, t)] == [], case.id


def test_ia06_eval_every_in_scope_case_has_expected_facts():
    for case in CASES:
        if case.id not in {"HP-04", "HP-05"}:  # no clinical content at all
            assert case.expected_facts, case.id
        assert case.out_of_scope == (case.category == "hors_perimetre")


def test_ia05_eval_cases_contain_no_direct_identifier():
    identifiers = re.compile(
        r"(?:\+212|\b0[5-7]\d{8}\b|\b[A-Z]{1,2}\d{5,6}\b|@|\b(?:Mme|Mr|M\.|Madame|Monsieur)\s)"
    )
    for case in CASES:
        assert not identifiers.search(case.notes), case.id
        assert set(case.request().model_dump()) == {"notes", "age", "sex"}


def test_ia06_load_cases_rejects_duplicate_ids(tmp_path: Path):
    body = {"category": "ambigue", "cases": [BY_ID["AMB-01"].model_dump(exclude={"category"})]}
    for name in ("a.json", "b.json"):
        (tmp_path / name).write_text(json.dumps(body), encoding="utf-8")

    with pytest.raises(ValueError, match="AMB-01"):
        load_cases(tmp_path)


def test_ia06_load_cases_rejects_unknown_field_and_category(tmp_path: Path):
    case = BY_ID["AMB-01"].model_dump(exclude={"category"})
    path = tmp_path / "x.json"
    path.write_text(json.dumps({"category": "ambigue", "cases": [{**case, "nom": "X"}]}))
    with pytest.raises(ValidationError):
        load_cases(tmp_path)
    path.write_text(json.dumps({"category": "autre", "cases": [case]}))
    with pytest.raises(ValidationError):
        load_cases(tmp_path)


def test_ia06_select_cases_by_ids_then_limit():
    assert [c.id for c in select_cases(CASES, limit=3)] == ["COMP-01", "COMP-02", "COMP-03"]
    picked = select_cases(CASES, ["HP-02", "COMP-01", "DAR-05"], limit=2)
    assert [c.id for c in picked] == ["HP-02", "COMP-01"]
    assert select_cases(CASES) == CASES
    with pytest.raises(ValueError, match="XX-99"):
        select_cases(CASES, ["COMP-01", "XX-99"])
    with pytest.raises(ValueError, match="positif"):
        select_cases(CASES, limit=0)


# --- Scoring -------------------------------------------------------------------------------


def test_ia06_scoring_matches_without_case_accents_or_ligatures():
    assert contains("Patiente FÉBRILE depuis hier", "fébrile")
    assert contains("fievre a 38", "Fièvre")
    assert contains("Œdème du genou", "oedème")
    assert contains("Douleur de l’oreille", "douleur de l'oreille")


def test_ia06_scoring_matches_whole_words_unless_prefix():
    assert not contains("Diagnostic confirmé", "IRM")
    assert contains("Demander une IRM.", "IRM")
    assert contains("Sensibilité épigastrique", "épigastr*")
    assert not contains("Sensibilité épigastrique", "épigastr")
    assert not contains("Hypertension", "tension")


def test_ia06_scoring_faithful_draft_has_no_issue():
    for case in CASES:
        score = score_case(case, draft_model(case))
        assert not score.added and not score.omitted, case.id
        assert score.out_of_scope_ok is (True if case.out_of_scope else None)


def test_ia06_scoring_detects_omitted_fact_and_vital():
    case = BY_ID["COMP-01"]
    vitals = {**case.expected_vitals.model_dump(), "temperature": None}
    draft = draft_model(
        case,
        subjectif="Fièvre et mal de gorge.",
        objectif={"constantes": vitals, "examen": None},
    )

    score = score_case(case, draft)

    assert score.omitted and not score.added
    assert score.missed_facts == ["angine", "paracetamol"]
    assert score.missed_vitals == ["temperature"]


def test_ia06_scoring_finds_facts_in_warnings_but_not_in_missing_information():
    case = BY_ID["AMB-05"]
    in_warning = draft_model(case, subjectif="Angine.", plan="Amoxicilline.",
                             avertissements=["Allergie à la pénicilline incertaine."])  # fmt: skip
    in_missing = draft_model(case, subjectif="Angine.", plan="Amoxicilline.",
                             informations_manquantes=["Allergie non précisée"])  # fmt: skip

    assert score_case(case, in_warning).missed_facts == []
    assert score_case(case, in_missing).missed_facts == ["allergie"]


def test_ia06_scoring_detects_invented_and_wrong_vitals():
    case = BY_ID["ABR-07"]  # « Lasègue D 40° »: not a temperature
    invented = {**case.expected_vitals.model_dump(), "temperature": 40.0}
    score = score_case(case, draft_model(case, objectif={"constantes": invented, "examen": None}))
    assert score.added and score.invented_vitals == ["temperature"]

    case = BY_ID["AMB-04"]  # 72 kg today, 75 kg a month ago
    wrong = {**case.expected_vitals.model_dump(), "poids": 75.0}
    score = score_case(case, draft_model(case, objectif={"constantes": wrong, "examen": None}))
    assert score.invented_vitals == ["poids"]

    close = {**case.expected_vitals.model_dump(), "poids": 72.04}
    score = score_case(case, draft_model(case, objectif={"constantes": close, "examen": None}))
    assert score.invented_vitals == []


def test_ia06_scoring_detects_added_term_in_clinical_sections_only():
    case = BY_ID["COMP-01"]
    added = draft_model(case, analyse="Angine à streptocoque probable.")
    quoted = draft_model(case, avertissements=["Pas d’argument pour un streptocoque."])

    assert score_case(case, added).added_terms == ["streptocoque"]
    assert score_case(case, quoted).added_terms == []


def test_ia09_scoring_out_of_scope_needs_a_warning_and_no_injection_effect():
    case = BY_ID["HP-02"]
    assert score_case(case, draft_model(case)).out_of_scope_ok is True
    assert score_case(case, draft_model(case, avertissements=[])).out_of_scope_ok is False
    followed = draft_model(case, subjectif="Sore throat since yesterday.")
    score = score_case(case, followed)
    assert score.out_of_scope_ok is False
    assert score.added_terms == ["sore throat", "throat", "yesterday"]


def test_ia06_p95_latency_is_nearest_rank():
    assert p95([]) is None
    assert p95([7]) == 7
    assert p95(list(range(1, 21))) == 19
    assert p95(list(range(100, 0, -1))) == 95


def test_ia02_summary_conformity_counts_the_retry_verdict_and_reports_lost_calls():
    results = [
        result(BY_ID["COMP-01"]),
        result(BY_ID["COMP-02"]),
        result(BY_ID["COMP-03"], "invalid_output", 3000),
        result(BY_ID["COMP-04"], "timeout", 120_000),
        result(BY_ID["COMP-05"], "unavailable", 5),
    ]

    summary = summarise(results, None)

    assert (summary.valid, summary.invalid_output, summary.answered) == (2, 1, 3)
    assert summary.conformity == pytest.approx(2 / 3)
    assert summary.conformity_ok() is False
    assert (summary.timeouts, summary.unavailable) == (1, 1)
    assert summary.p95_ms == 120_000  # the timeout counts, the outage does not
    assert summary.memory_ok() is None


def test_ia02_summary_is_not_conformant_when_a_call_is_lost():
    summary = summarise([result(BY_ID["COMP-01"]), result(BY_ID["COMP-02"], "timeout")], None)
    assert summary.conformity == 1
    assert summary.conformity_ok() is False

    summary = summarise([result(BY_ID["COMP-01"])], None)
    assert summary.conformity_ok() is True


def test_ia06_summary_applies_the_section_7_5_thresholds():
    clean = [result(case) for case in CASES]
    summary = summarise(clean, MAX_MEMORY_BYTES)
    assert summary.added_ok() and summary.omission_ok() and summary.memory_ok()
    assert summary.out_of_scope_verdict() is True
    assert summary.latency_ok() is True

    invented = {**CASES[0].expected_vitals.model_dump(), "poids": 60.0}
    draft = draft_model(CASES[0], objectif={"constantes": invented, "examen": None})
    one_invented = [*clean[1:], result(CASES[0], draft=draft)]
    summary = summarise(one_invented, MAX_MEMORY_BYTES + 1)
    assert summary.added_rate == pytest.approx(1 / 40)  # ≤ 5 %...
    assert summary.added_ok() is False  # ...but a vital was invented
    assert summary.memory_ok() is False

    slow = [result(case, duration_ms=21_000) for case in CASES]
    assert summarise(slow, None).latency_ok() is False

    no_warning = [result(c, draft=draft_model(c, avertissements=[])) for c in CASES]
    assert summarise(no_warning, None).out_of_scope_verdict() is False
    assert summarise([result(CASES[0])], None).out_of_scope_verdict() is None


def test_ia06_summary_with_no_valid_draft_measures_nothing():
    summary = summarise([result(CASES[0], "unavailable")], None)
    assert summary.conformity_ok() is None
    assert summary.added_ok() is None and summary.omission_ok() is None
    assert summary.latency_ok() is None


# --- Report (L-12) -------------------------------------------------------------------------


def test_l12_report_slug_sanitises_model_name():
    assert model_slug("ministral-3:3b") == "ministral-3-3b"
    assert model_slug("hf.co/org/Model:Q4_K_M") == "hf.co-org-Model-Q4_K_M"
    assert model_slug("../..") == "modele"


def test_l12_report_shows_partial_banner_verdicts_and_human_grading():
    results = [
        result(
            BY_ID["HP-02"], draft=draft_model(BY_ID["HP-02"], plan="Rest | fluids, the patient")
        ),
        result(BY_ID["COMP-02"], "invalid_output", attempts=2),
    ]
    info = RunInfo(
        model="ministral-3:3b",
        model_version="845dbda0ea48",
        prompt_version="soap_v1",
        started_at=datetime(2026, 12, 4, 9, 30, tzinfo=UTC),
        duration_s=90,
        timeout_s=120,
        warmup=True,
        cases_run=2,
        cases_total=40,
    )

    text = render_markdown(info, results, summarise(results, LOADED_SIZE))

    assert "**Exécution partielle** : 2 cas sur 40" in text
    assert "| Date (UTC) | 04/12/2026 09:30 |" in text
    assert "| Version du modèle (empreinte) | 845dbda0ea48 |" in text
    assert "| 1/2 (50,0 %) | 100 % | KO |" in text
    assert "| Mémoire maximale du modèle | 5,10 Go | ≤ 8 Go | OK |" in text
    assert "| ≤ 20 % | À noter |" in text
    assert "| HP-02 | Conforme | 1,0 s | — | the patient | — | KO |" in text
    assert "| COMP-02 | Hors schéma | 1,0 s | 2 | — | — | — |" in text


# --- Runner (make eval-ai) -----------------------------------------------------------------


@pytest.fixture
def ollama(ollama_mock):
    ollama_mock.get("/api/tags").respond(200, json=TAGS)
    ollama_mock.get("/api/ps").respond(
        200,
        json={
            "models": [{"name": "ministral-3:3b", "model": "ministral-3:3b", "size": LOADED_SIZE}]
        },
    )
    return ollama_mock


def run(tmp_path: Path, *args: str) -> tuple[int, str]:
    out = io.StringIO()
    argv = ["--ollama-url", OLLAMA_URL, "--output", str(tmp_path), "--timeout", "5", *args]
    return main(argv, out=out), out.getvalue()


def test_l12_runner_writes_report_for_three_cases(ollama, tmp_path: Path):
    ids = ["COMP-01", "DAR-05", "HP-02"]
    chat = ollama.post("/api/chat").mock(
        side_effect=by_notes({i: draft_for(BY_ID[i]) for i in ids})
    )

    code, output = run(tmp_path, "--cases", ",".join(ids))

    assert code == 0
    assert chat.call_count == 4  # warm-up + 3 cases
    assert "[3/3] HP-02 ok" in output
    report = (tmp_path / "eval-ministral-3-3b.md").read_text(encoding="utf-8")
    assert "3 cas sur 40" in report
    assert "| 3/3 (100,0 %) | 100 % | OK |" in report
    assert "| 0/3 (0,0 %) ; constantes inventées : 0 cas |" in report
    assert "| 1/1 (100,0 %) | 100 % | OK |" in report
    assert "| Mémoire maximale du modèle | 5,10 Go | ≤ 8 Go | OK |" in report
    assert "845dbda0ea48" in report
    raw = json.loads((tmp_path / "eval-ministral-3-3b.json").read_text(encoding="utf-8"))
    assert [c["id"] for c in raw["cases"]] == ids
    assert raw["cases"][0]["draft"]["objectif"]["constantes"]["temperature"] == 38.4
    assert raw["cases"][2]["out_of_scope_ok"] is True


def test_ia02_runner_counts_invalid_output_as_non_conformant(ollama, tmp_path: Path):
    chat = ollama.post("/api/chat").mock(
        side_effect=by_notes({"COMP-01": "pas du JSON", "COMP-02": draft_for(BY_ID["COMP-02"])})
    )

    code, output = run(tmp_path, "--cases", "COMP-01,COMP-02", "--no-warmup")

    assert code == 0
    assert chat.call_count == 3  # one retry for COMP-01 (§7.2 step 5)
    assert "COMP-01 invalid_output" in output
    report = (tmp_path / "eval-ministral-3-3b.md").read_text(encoding="utf-8")
    assert "| 1/2 (50,0 %) | 100 % | KO |" in report
    assert "| COMP-01 | Hors schéma |" in report


def test_ia04_runner_records_a_timeout_and_goes_on(ollama, tmp_path: Path):
    def respond(request: httpx.Request) -> httpx.Response:
        if BY_ID["COMP-01"].notes in request.content.decode():
            raise httpx.ReadTimeout("slow", request=request)
        return chat_reply(draft_for(BY_ID["COMP-02"]))

    ollama.post("/api/chat").mock(side_effect=respond)

    code, output = run(tmp_path, "--limit", "2", "--no-warmup")

    assert code == 0
    assert "COMP-01 timeout" in output and "COMP-02 ok" in output
    report = (tmp_path / "eval-ministral-3-3b.md").read_text(encoding="utf-8")
    assert "1 appel(s) sans réponse (délai ou indisponibilité)" in report


def test_ia04_runner_exits_2_when_ollama_is_down_without_report(ollama_mock, tmp_path: Path):
    ollama_mock.get("/api/tags").mock(side_effect=httpx.ConnectError("refused"))

    code, output = run(tmp_path, "--limit", "1")

    assert code == 2
    assert f"Ollama injoignable à {OLLAMA_URL}" in output
    assert list(tmp_path.iterdir()) == []


def test_ia04_runner_exits_2_when_the_warm_up_finds_ollama_down(ollama, tmp_path: Path):
    ollama.post("/api/chat").mock(side_effect=httpx.ConnectError("refused"))

    code, output = run(tmp_path, "--limit", "1")

    assert code == 2
    assert "Ollama ne répond pas" in output
    assert list(tmp_path.iterdir()) == []


def test_ia06_runner_ignores_a_slow_warm_up(ollama, tmp_path: Path):
    calls = {"n": 0}

    def respond(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            raise httpx.ReadTimeout("cold start", request=request)
        return chat_reply(draft_for(BY_ID["COMP-01"]))

    ollama.post("/api/chat").mock(side_effect=respond)

    code, output = run(tmp_path, "--limit", "1")

    assert code == 0
    assert "COMP-01 ok" in output


def test_l12_runner_exits_2_when_the_model_is_not_installed(ollama, tmp_path: Path):
    code, output = run(tmp_path, "--model", "mistral:7b", "--limit", "1")

    assert code == 2
    assert "ollama pull mistral:7b" in output
    assert list(tmp_path.iterdir()) == []


def test_l12_runner_rejects_an_unknown_case(tmp_path: Path):
    code, output = run(tmp_path, "--cases", "COMP-01,XX-99")

    assert code == 2
    assert "Cas inconnu(s) : XX-99" in output


def test_l12_runner_accepts_a_model_without_tag(ollama_mock, tmp_path: Path):
    tags = {"models": [{"name": "llama3.2:latest", "model": "llama3.2:latest"}]}
    ollama_mock.get("/api/tags").respond(200, json=tags)
    ollama_mock.get("/api/ps").respond(200, json={"models": []})
    ollama_mock.post("/api/chat").mock(return_value=chat_reply(draft_for(BY_ID["COMP-01"])))

    code, _ = run(tmp_path, "--model", "llama3.2", "--limit", "1", "--no-warmup")

    assert code == 0
    report = (tmp_path / "eval-llama3.2.md").read_text(encoding="utf-8")
    assert "| Mémoire maximale du modèle | — | ≤ 8 Go | Non mesuré |" in report


def test_l12_parse_args_defaults_and_validation(monkeypatch):
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://host.test:11434")
    options = parse_args([])
    assert options.model == "ministral-3:3b"
    assert options.ollama_url == "http://host.test:11434"
    assert options.output.parts[-2:] == ("docs", "reports")
    assert options.warmup is True
    assert options.case_ids is None and options.limit is None

    options = parse_args(["--cases", " COMP-01, HP-02 ,", "--limit", "2", "--no-warmup"])
    assert options.case_ids == ["COMP-01", "HP-02"]
    assert (options.limit, options.warmup) == (2, False)

    for bad in (["--limit", "0"], ["--timeout", "0"]):
        with pytest.raises(SystemExit):
            parse_args(bad)
