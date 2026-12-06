"""Dictation benchmark: word error rate and IA-10 duration ratio per Whisper model (D-62).

    python -m eval.dictation_bench [--models small,medium,large-v3-turbo] [--repeat N]
        [--no-prompt | --compare-prompt] [--show-text] [--out report.md]

Each recording of `eval/dictation/` (`d01.webm` …, see its README) goes through
`WhisperTranscriber`, the code path of `/v1/transcribe` (device detection, int8 on CPU /
float16 on CUDA, VAD, the dictation prompt). The first file is transcribed once more first,
not counted, so the model load is not measured. The recommended model is the most accurate
(lowest WER) of those whose p95 duration ratio is ≤ 1.5 (IA-10). Absent models are downloaded
into `--model-dir`. The recordings are fictitious; transcripts are printed only with
`--show-text`.
"""

import argparse
import asyncio
import gc
import json
import math
import re
import sys
import unicodedata
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final, TextIO, cast, get_args

from app.config import Settings, WhisperModelName
from app.prompts import DICTATION_PROMPT_VERSION
from app.transcription import WhisperTranscriber
from eval.dictation_timing import IA10_MAX_RATIO

CASES_DIR: Final = Path(__file__).resolve().parent / "dictation"
AUDIO_EXTENSIONS: Final = (".webm", ".ogg", ".wav", ".m4a", ".mp4")
DEFAULT_MODELS: Final[tuple[str, ...]] = get_args(WhisperModelName)

# Normalisation applied to the reference and the transcript alike (README: « What the report
# says »): spoken and written forms of the same thing are not counted as errors.
_PHRASES: Final = (
    (re.compile(r"\bmilligrammes?\b"), "mg"),
    (re.compile(r"\b(?:kilogrammes?|kilos?)\b"), "kg"),
    (re.compile(r"\b(?:grammes?|g) par litre\b"), "g/l"),
    (re.compile(r"\bpour ?cent\b"), "%"),
    (re.compile(r"\bpar minute\b"), "/min"),
)
_NUMBERS: Final = {
    word: str(value)
    for value, words in enumerate(
        [
            ("zéro",),
            ("un", "une"),
            ("deux",),
            ("trois",),
            ("quatre",),
            ("cinq",),
            ("six",),
            ("sept",),
            ("huit",),
            ("neuf",),
            ("dix",),
            ("onze",),
            ("douze",),
            ("treize",),
            ("quatorze",),
            ("quinze",),
            ("seize",),
            ("dix-sept",),
            ("dix-huit",),
            ("dix-neuf",),
            ("vingt",),
        ]
    )
    for word in words
} | {"mille": "1000"}
# Thousands separators: space, no-break space, narrow no-break space (1 000 → 1000).
_SPACES: Final = " " + chr(0xA0) + chr(0x202F)
_TOKEN: Final = re.compile(r"\d+(?:,\d+)?|[^\W\d_]+(?:-[^\W\d_]+)*|%|/")


def normalise(text: str) -> list[str]:
    """Words of a text for WER: lower case, no punctuation, one spelling per spoken form."""
    text = unicodedata.normalize("NFC", text).lower().replace("œ", "oe").replace("æ", "ae")
    text = text.replace("’", "'")
    text = re.sub(r"(\d)\.(\d)", r"\1,\2", text)  # 1.45 → 1,45 (French decimal comma)
    text = re.sub(rf"(\d)[{_SPACES}](\d{{3}})\b", r"\1\2", text)  # 1 000 → 1000
    for pattern, replacement in _PHRASES:
        text = pattern.sub(replacement, text)
    words: list[str] = []
    for word in _TOKEN.findall(text):
        if word == "/":
            continue  # « 15/9 » and « 15 9 » are the same dictation
        if word in _NUMBERS:
            words.append(_NUMBERS[word])
        elif "-" in word:
            words.extend(_NUMBERS.get(part, part) for part in word.split("-"))
        else:
            words.append(word)
    return words


def edit_distance(reference: Sequence[str], hypothesis: Sequence[str]) -> int:
    """Word-level Levenshtein distance (substitutions + deletions + insertions)."""
    previous = list(range(len(hypothesis) + 1))
    for i, ref_word in enumerate(reference, start=1):
        current = [i]
        for j, hyp_word in enumerate(hypothesis, start=1):
            cost = 0 if ref_word == hyp_word else 1
            current.append(min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost))
        previous = current
    return previous[-1]


def p95(values: Sequence[float]) -> float:
    """Nearest-rank 95th percentile (with 5 files: the slowest)."""
    if not values:
        return 0.0
    ordered = sorted(values)
    return ordered[max(0, math.ceil(0.95 * len(ordered)) - 1)]


@dataclass(frozen=True)
class Case:
    id: str
    theme: str
    text: str


@dataclass(frozen=True)
class Run:
    case_id: str
    reference_words: int
    errors: int
    audio_seconds: float
    duration_ms: int
    text: str

    @property
    def ratio(self) -> float:
        return (self.duration_ms / 1000) / self.audio_seconds if self.audio_seconds else 0.0


@dataclass
class ModelResult:
    model: str
    prompt: bool
    device: str = ""
    compute_type: str = ""
    runs: list[Run] = field(default_factory=list)

    @property
    def label(self) -> str:
        return self.model if self.prompt else f"{self.model} (sans prompt)"

    @property
    def wer(self) -> float:
        words = sum(r.reference_words for r in self.runs)
        return sum(r.errors for r in self.runs) / words if words else 0.0

    @property
    def mean_ratio(self) -> float:
        return sum(r.ratio for r in self.runs) / len(self.runs) if self.runs else 0.0

    @property
    def p95_ratio(self) -> float:
        return p95([r.ratio for r in self.runs])

    @property
    def fast_enough(self) -> bool:
        return bool(self.runs) and self.p95_ratio <= IA10_MAX_RATIO


def choose(results: Sequence[ModelResult]) -> ModelResult | None:
    """Lowest WER among the prompted models within IA-10; ties go to the faster one."""
    eligible = [r for r in results if r.prompt and r.fast_enough]
    return min(eligible, key=lambda r: (round(r.wer, 6), r.p95_ratio), default=None)


def load_cases(directory: Path = CASES_DIR) -> list[Case]:
    raw: list[dict[str, Any]] = json.loads((directory / "cases.json").read_text("utf-8"))
    return [Case(c["id"], c["theme"], c["text"]) for c in raw]


def find_audio(directory: Path, cases: Sequence[Case]) -> tuple[dict[str, Path], list[str]]:
    found: dict[str, Path] = {}
    for case in cases:
        for extension in AUDIO_EXTENSIONS:
            path = directory / f"{case.id}{extension}"
            if path.is_file():
                found[case.id] = path
                break
    return found, [c.id for c in cases if c.id not in found]


TranscriberFactory = Callable[..., Any]


async def bench_model(
    transcriber: Any,
    cases: Sequence[Case],
    audio: dict[str, Path],
    result: ModelResult,
    repeat: int,
) -> None:
    first = audio[cases[0].id].read_bytes()
    await transcriber.transcribe(first)  # warm-up: model load not measured
    for _ in range(repeat):
        for case in cases:
            transcript = await transcriber.transcribe(audio[case.id].read_bytes())
            reference = normalise(case.text)
            result.runs.append(
                Run(
                    case_id=case.id,
                    reference_words=len(reference),
                    errors=edit_distance(reference, normalise(transcript.text)),
                    audio_seconds=transcript.audio_seconds,
                    duration_ms=transcript.duration_ms,
                    text=transcript.text,
                )
            )
    result.device, result.compute_type = transcriber.device, transcriber.compute_type


def _pct(value: float) -> str:
    return f"{value * 100:.1f} %".replace(".", ",")


def _num(value: float) -> str:
    return f"{value:.2f}".replace(".", ",")


def render(
    results: Sequence[ModelResult],
    cases: Sequence[Case],
    *,
    threads: int,
    repeat: int,
    show_text: bool,
    when: datetime,
) -> str:
    chosen = choose(results)
    lines = [
        "# Dictée vocale — précision et vitesse par modèle Whisper (D-62, IA-10)",
        "",
        f"Mesure du {when:%d/%m/%Y à %H:%M} UTC · {len(cases)} dictées fictives"
        f", {repeat} passage(s) · {threads} threads CPU · prompt `{DICTATION_PROMPT_VERSION}`"
        " · beam 5, VAD, condition_on_previous_text désactivé.",
        "",
        "| Modèle | Matériel | WER | Ratio moyen | Ratio p95 | IA-10 (p95 ≤ 1,5) |",
        "| --- | --- | ---: | ---: | ---: | --- |",
    ]
    for r in results:
        verdict = "OK" if r.fast_enough else "TROP LENT"
        lines.append(
            f"| {r.label} | {r.device}/{r.compute_type} | {_pct(r.wer)} | {_num(r.mean_ratio)}"
            f" | {_num(r.p95_ratio)} | {verdict} |"
        )
    lines += ["", "## Par fichier (WER · ratio max)", ""]
    lines.append("| Fichier | Mots | " + " | ".join(r.label for r in results) + " |")
    lines.append("| --- | ---: |" + " ---: |" * len(results))
    for case in cases:
        cells = []
        for r in results:
            runs = [x for x in r.runs if x.case_id == case.id]
            words = sum(x.reference_words for x in runs)
            wer = sum(x.errors for x in runs) / words if words else 0.0
            ratio = max((x.ratio for x in runs), default=0.0)
            cells.append(f"{_pct(wer)} · {_num(ratio)}")
        words = len(normalise(case.text))
        lines.append(f"| {case.id} | {words} | " + " | ".join(cells) + " |")
    lines.append("")
    if chosen is None:
        lines.append(
            "**Modèle retenu : aucun** (aucun modèle ne tient p95 ≤ 1,5 sur cette machine)."
        )
    else:
        lines.append(
            f"**Modèle retenu : `{chosen.model}`** — WER le plus bas ({_pct(chosen.wer)}) parmi"
            f" les modèles dont le ratio p95 ≤ 1,5 (p95 {_num(chosen.p95_ratio)})."
        )
    if show_text:
        lines += ["", "## Transcriptions (textes fictifs)", ""]
        for r in results:
            for run in r.runs:
                lines.append(f"- {r.label} · {run.case_id} : {run.text}")
    return "\n".join(lines) + "\n"


def _transcriber(
    factory: TranscriberFactory, args: argparse.Namespace, model: str, prompt: bool
) -> Any:
    settings = Settings(
        ai_service_token="-" * 32,
        ai_device=args.device,
        whisper_model=cast(WhisperModelName, model),
        whisper_model_dir=args.model_dir,
        whisper_cpu_threads=args.threads,
        whisper_prefetch=False,
        transcribe_timeout=900,
    )
    return factory(settings) if prompt else factory(settings, prompt="")


def main(
    argv: Sequence[str] | None = None,
    out: TextIO = sys.stdout,
    factory: TranscriberFactory = WhisperTranscriber,
    cases_dir: Path = CASES_DIR,
) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--models", default=",".join(DEFAULT_MODELS))
    parser.add_argument("--model-dir", default="/models/whisper")
    parser.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda"])
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--repeat", type=int, default=1)
    prompt_group = parser.add_mutually_exclusive_group()
    prompt_group.add_argument("--no-prompt", action="store_true")
    prompt_group.add_argument("--compare-prompt", action="store_true")
    parser.add_argument("--show-text", action="store_true")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args(argv)

    models = [m.strip() for m in args.models.split(",") if m.strip()]
    unknown = [m for m in models if m not in DEFAULT_MODELS]
    if unknown or not models or args.repeat < 1:
        print(f"Modèles possibles : {', '.join(DEFAULT_MODELS)} ; REPEAT ≥ 1.", file=out)
        return 2
    cases = load_cases(cases_dir)
    audio, missing = find_audio(cases_dir, cases)
    if missing:
        print(f"Enregistrements absents de {cases_dir} : {', '.join(missing)}", file=out)
        print("Voir ai-service/eval/dictation/README.md.", file=out)
        return 2

    modes = [False] if args.no_prompt else [True, False] if args.compare_prompt else [True]
    results: list[ModelResult] = []
    for model in models:
        for prompt in modes:
            transcriber = _transcriber(factory, args, model, prompt)
            if not transcriber.ready:
                print(f"Téléchargement de {model}…", file=out, flush=True)
                thread = transcriber.prefetch()
                if thread is not None:
                    thread.join()
                if not transcriber.ready:
                    print(f"Échec du téléchargement de {model}.", file=out)
                    return 2
            result = ModelResult(model=model, prompt=prompt)
            label = result.label
            print(f"Mesure de {label}…", file=out, flush=True)
            asyncio.run(bench_model(transcriber, cases, audio, result, args.repeat))
            results.append(result)
            del transcriber
            gc.collect()  # free the previous model before loading the next one

    report = render(
        results,
        cases,
        threads=args.threads,
        repeat=args.repeat,
        show_text=args.show_text,
        when=datetime.now(UTC),
    )
    print(report, file=out)
    if args.out is not None:
        args.out.write_text(report, encoding="utf-8", newline="\n")
        print(f"Rapport : {args.out}", file=out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
