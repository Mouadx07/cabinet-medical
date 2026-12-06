"""Dictation benchmark (D-62, IA-10): normalisation, WER, p95, model choice, report."""

import html
import io
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, ClassVar

import pytest

from eval import dictation_bench
from eval.dictation_bench import (
    CASES_DIR,
    Case,
    ModelResult,
    Run,
    choose,
    edit_distance,
    load_cases,
    main,
    normalise,
    p95,
)

# Normalisation and metrics ----------------------------------------------------------------


@pytest.mark.parametrize(
    ("spoken", "written"),
    [
        ("TA à 15/9, FC à 88 par minute.", "ta à 15 9 fc à 88/min"),
        ("SpO2 à 97 pour cent", "SpO2 à 97 %"),
        ("metformine 1 000 milligrammes", "Metformine 1000 mg"),
        ("glycémie à 1.45 grammes par litre", "Glycémie à 1,45 g/l"),
        ("1,45 g par litre", "1,45 g/l"),
        ("80 mg par kilo et par jour", "80 mg par kg et par jour"),
        ("trois jours, un comprimé, dix-sept ans", "3 jours, 1 comprimé, 17 ans"),
        ("Œdèmes", "oedèmes"),
        ("dyspnée d’effort", "dyspnée d'effort"),
        ("mille", "1000"),
    ],
)
def test_d62_normalise_treats_spoken_and_written_forms_alike(spoken, written):
    assert normalise(spoken) == normalise(written)


def test_d62_normalise_keeps_accents_and_splits_compounds():
    assert normalise("Céphalées cardio-pulmonaire, SpO2.") == [
        "céphalées",
        "cardio",
        "pulmonaire",
        "spo",
        "2",
    ]
    assert normalise("cephalees") != normalise("céphalées")  # a missing accent is an error


def test_d62_edit_distance_counts_substitutions_deletions_insertions():
    ref = ["ta", "à", "15", "9"]
    assert edit_distance(ref, ref) == 0
    assert edit_distance(ref, ["ta", "a", "15", "9"]) == 1  # substitution
    assert edit_distance(ref, ["ta", "15", "9"]) == 1  # deletion
    assert edit_distance(ref, ["la", "ta", "à", "15", "9"]) == 1  # insertion
    assert edit_distance(ref, []) == 4
    assert edit_distance([], ["x"]) == 1


def test_ia10_p95_is_nearest_rank():
    assert p95([0.2, 0.9, 0.4, 0.3, 0.5]) == 0.9  # 5 files: the slowest
    assert p95([float(i) for i in range(1, 101)]) == 95.0
    assert p95([]) == 0.0


def run(case_id: str, errors: int, ratio: float, words: int = 10) -> Run:
    return Run(case_id, words, errors, 10.0, round(ratio * 10_000), "")


def result(model: str, errors: int, ratio: float, prompt: bool = True) -> ModelResult:
    return ModelResult(model, prompt, runs=[run("d01", errors, ratio)])


def test_d62_choose_most_accurate_model_within_ia10():
    small = result("small", 3, 0.3)
    medium = result("medium", 1, 1.2)
    turbo = result("large-v3-turbo", 0, 1.6)  # most accurate but too slow

    assert choose([small, medium, turbo]) is medium
    assert medium.wer == pytest.approx(0.1)


def test_d62_choose_exactly_one_and_a_half_is_allowed_ties_go_to_the_faster():
    medium = result("medium", 1, 1.5)
    turbo = result("large-v3-turbo", 1, 0.9)

    assert choose([medium, turbo]) is turbo
    assert choose([medium]) is medium


def test_d62_choose_ignores_rows_without_prompt_and_may_find_none():
    assert choose([result("small", 0, 0.2, prompt=False), result("medium", 0, 2.0)]) is None
    assert choose([]) is None
    assert choose([ModelResult("small", True)]) is None  # no run


# Cases, README and recorder page stay in sync ----------------------------------------------


def test_d62_five_cases_with_unique_ids():
    cases = load_cases()

    assert [c.id for c in cases] == ["d01", "d02", "d03", "d04", "d05"]
    assert all(len(normalise(c.text)) >= 20 for c in cases)


@pytest.mark.parametrize("name", ["README.md", "recorder.html"])
def test_d62_readme_and_recorder_show_the_reference_texts(name):
    page = (CASES_DIR / name).read_text(encoding="utf-8")
    page = html.unescape(page) if name.endswith(".html") else page

    for case in load_cases():
        assert case.text in page, case.id


def test_d62_recorder_uses_the_app_capture_settings():
    page = (CASES_DIR / "recorder.html").read_text(encoding="utf-8")
    model = Path(__file__).resolve().parents[2] / (
        "frontend/src/app/apps/consultations/ai/dictation.model.ts"
    )
    app = model.read_text(encoding="utf-8")

    for line in (
        "channelCount: 1",
        "echoCancellation: true",
        "noiseSuppression: true",
        "autoGainControl: true",
    ):
        assert line in page
        assert line in app
    assert "audioBitsPerSecond: 32000" in page
    assert "DICTATION_BITS_PER_SECOND = 32_000" in app


# main() with a fake transcriber -------------------------------------------------------------


@dataclass
class FakeTranscript:
    text: str
    audio_seconds: float
    duration_ms: int


class FakeTranscriber:
    """Perfect transcript for `small` (fast), one error per file for `medium` (slower)."""

    instances: ClassVar[list["FakeTranscriber"]] = []

    def __init__(self, settings: Any, *, prompt: str | None = None) -> None:
        self.settings = settings
        self.prompt = prompt
        self.ready = settings.whisper_model != "large-v3-turbo"
        self.device, self.compute_type = "cpu", "int8"
        self.calls = 0
        FakeTranscriber.instances.append(self)

    def prefetch(self) -> None:
        self.ready = True

    async def transcribe(self, audio: bytes) -> FakeTranscript:
        self.calls += 1
        reference = json.loads(audio)["text"]
        model = self.settings.whisper_model
        if model == "small":
            return FakeTranscript(reference, 10.0, 3_000)
        if model == "medium":
            return FakeTranscript(reference + " euh", 10.0, 9_000)
        return FakeTranscript(reference, 10.0, 20_000)


@pytest.fixture
def cases_dir(tmp_path):
    cases = [Case(f"d0{i}", "Thème", f"Céphalées depuis {i} jours, TA à 13/8.") for i in (1, 2)]
    payload = [{"id": c.id, "theme": c.theme, "text": c.text} for c in cases]
    (tmp_path / "cases.json").write_text(json.dumps(payload), encoding="utf-8")
    for case in cases:  # the fake "audio" carries its own reference text
        (tmp_path / f"{case.id}.webm").write_text(json.dumps({"text": case.text}), "utf-8")
    FakeTranscriber.instances = []
    return tmp_path


def run_main(cases_dir: Path, *argv: str) -> tuple[int, str]:
    out = io.StringIO()
    code = main(list(argv), out=out, factory=FakeTranscriber, cases_dir=cases_dir)
    return code, out.getvalue()


def test_d62_report_table_and_recommendation(cases_dir, tmp_path):
    report = tmp_path / "eval-dictation.md"

    code, text = run_main(cases_dir, "--models", "small,medium", "--out", str(report))

    assert code == 0
    assert "| small | cpu/int8 | 0,0 % | 0,30 | 0,30 | OK |" in text
    assert "| medium | cpu/int8 | 12,5 % | 0,90 | 0,90 | OK |" in text
    assert "**Modèle retenu : `small`**" in text
    assert "prompt `dictation_v1`" in text
    assert report.read_text(encoding="utf-8") in text
    assert "Céphalées" not in text  # transcripts only with --show-text
    # warm-up (not counted) + one run per file
    assert [t.calls for t in FakeTranscriber.instances] == [3, 3]
    assert all(t.prompt is None for t in FakeTranscriber.instances)  # versioned prompt


def test_ia10_too_slow_model_is_flagged_and_downloaded_first(cases_dir):
    code, text = run_main(cases_dir, "--models", "large-v3-turbo")

    assert code == 0
    assert "Téléchargement de large-v3-turbo" in text
    assert "| large-v3-turbo | cpu/int8 | 0,0 % | 2,00 | 2,00 | TROP LENT |" in text
    assert "**Modèle retenu : aucun**" in text


def test_d62_compare_prompt_adds_a_row_without_prompt(cases_dir):
    code, text = run_main(cases_dir, "--models", "small", "--compare-prompt", "--show-text")

    assert code == 0
    assert [t.prompt for t in FakeTranscriber.instances] == [None, ""]
    assert "| small (sans prompt) |" in text
    assert "- small · d01 : Céphalées depuis 1 jours" in text


def test_d62_repeat_runs_each_file_several_times(cases_dir):
    code, _ = run_main(cases_dir, "--models", "small", "--repeat", "3", "--no-prompt")

    assert code == 0
    assert FakeTranscriber.instances[0].calls == 1 + 2 * 3
    assert FakeTranscriber.instances[0].prompt == ""


def test_d62_missing_recordings_exit_2_and_point_to_the_readme(cases_dir):
    (cases_dir / "d02.webm").unlink()

    code, text = run_main(cases_dir)

    assert code == 2
    assert "d02" in text
    assert "README.md" in text
    assert FakeTranscriber.instances == []


@pytest.mark.parametrize("argv", [("--models", "large"), ("--models", ""), ("--repeat", "0")])
def test_d62_invalid_options_exit_2(cases_dir, argv):
    code, text = run_main(cases_dir, *argv)

    assert code == 2
    assert "small, medium, large-v3-turbo" in text


def test_d62_other_audio_formats_are_found(cases_dir):
    (cases_dir / "d02.webm").rename(cases_dir / "d02.m4a")

    audio, missing = dictation_bench.find_audio(cases_dir, load_cases(cases_dir))

    assert missing == []
    assert audio["d02"].suffix == ".m4a"
