"""`make eval-ai`: run the evaluation cases against a local Ollama model (cahier §7.5, L-12).

    python -m eval.runner --model ministral-3:3b [--limit 3] [--cases COMP-01,HP-02]

Each case goes through `app.soap.generate_soap_draft`, the code path of the application:
same versioned prompt, JSON schema, single retry and RG-15 vitals checks. Ollama runs
natively on the host (D-29); `OLLAMA_BASE_URL` or `--ollama-url` points to it.

- The model must be installed (`ollama pull <model>`), else exit code 2 and no report.
- One warm-up draft, not counted, loads the model so the p95 does not include the cold
  start (`--no-warmup` to skip it). Ollama unreachable there → exit code 2, no report.
- The size of the loaded model is read from `/api/ps` every 0.5 s; the peak is reported.
- Writes `docs/reports/eval-<model>.md` and `.json`. Exit code 0 once the report is written,
  whatever the verdicts: the report carries them.
"""

import argparse
import asyncio
import os
import secrets
import sys
import time
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final, TextIO

import httpx

from app.config import Settings
from app.errors import ServiceError
from app.ollama import OllamaClient
from app.prompts import SOAP_PROMPT_VERSION, load_prompt
from app.soap import SoapRequest, generate_soap_draft
from eval.cases import EvalCase, load_cases, select_cases
from eval.report import RunInfo, write_reports
from eval.scoring import CaseResult, Outcome, score_case, summarise

DEFAULT_MODEL: Final = "ministral-3:3b"  # D-64
DEFAULT_OLLAMA_URL: Final = "http://localhost:11434"
DEFAULT_TIMEOUT_S: Final = 120.0
DEFAULT_OUTPUT: Final = Path(__file__).resolve().parents[2] / "docs" / "reports"
SAMPLE_INTERVAL_S: Final = 0.5
PROBE_TIMEOUT_S: Final = 2.0
EXIT_SETUP_ERROR: Final = 2

WARMUP_REQUEST: Final = SoapRequest(notes="Toux sèche depuis 2 jours. T 37,5.", age=30, sex="F")
OUTCOMES: Final[dict[str, Outcome]] = {
    "ai_invalid_output": "invalid_output",
    "ai_timeout": "timeout",
    "ai_unavailable": "unavailable",
}


class SetupError(Exception):
    """The run cannot start (Ollama unreachable, model missing): no report is written."""


@dataclass(frozen=True)
class Options:
    model: str
    ollama_url: str
    output: Path
    timeout_s: float
    warmup: bool
    case_ids: list[str] | None
    limit: int | None
    sample_interval_s: float = SAMPLE_INTERVAL_S


class OllamaProbe:
    """Installed and loaded models, read from Ollama's admin endpoints."""

    def __init__(self, base_url: str, transport: httpx.AsyncBaseTransport | None = None):
        self._http = httpx.AsyncClient(
            base_url=base_url, timeout=PROBE_TIMEOUT_S, transport=transport
        )

    async def aclose(self) -> None:
        await self._http.aclose()

    async def _models(self, path: str) -> list[dict[str, Any]] | None:
        try:
            response = await self._http.get(path)
            response.raise_for_status()
            models = response.json().get("models", [])
        except (httpx.HTTPError, ValueError, AttributeError):
            return None
        return [m for m in models if isinstance(m, dict)] if isinstance(models, list) else None

    async def installed(self, model: str) -> bool | None:
        """Whether `model` is installed; None when Ollama is unreachable."""
        models = await self._models("/api/tags")
        if models is None:
            return None
        return any(_same_model(model, entry) for entry in models)

    async def loaded_size(self, model: str) -> int | None:
        """Memory size of `model` if loaded (`/api/ps`), else None."""
        for entry in await self._models("/api/ps") or []:
            size = entry.get("size")
            if _same_model(model, entry) and isinstance(size, int) and not isinstance(size, bool):
                return size
        return None


def _same_model(model: str, entry: dict[str, Any]) -> bool:
    names = {entry.get("name"), entry.get("model")}
    return model in names or f"{model}:latest" in names


async def sample_peak(
    probe: OllamaProbe, model: str, stop: asyncio.Event, interval: float
) -> int | None:
    """Largest size of the loaded model seen until `stop` is set."""
    peak: int | None = None
    while True:
        size = await probe.loaded_size(model)
        if size is not None and (peak is None or size > peak):
            peak = size
        try:
            await asyncio.wait_for(stop.wait(), timeout=interval)
        except TimeoutError:
            continue
        return peak


async def run_case(
    ollama: OllamaClient, case: EvalCase, prompt: str, deadline: float
) -> CaseResult:
    started = time.perf_counter()
    try:
        response = await generate_soap_draft(ollama, case.request(), prompt, deadline)
    except ServiceError as error:
        return CaseResult(
            case=case,
            outcome=OUTCOMES.get(error.code, "unavailable"),
            duration_ms=round((time.perf_counter() - started) * 1000),
        )
    meta = response.meta
    return CaseResult(
        case=case,
        outcome="ok",
        duration_ms=meta.duration_ms,
        attempts=meta.attempts,
        prompt_tokens=meta.prompt_tokens,
        completion_tokens=meta.completion_tokens,
        draft=response.draft,
        score=score_case(case, response.draft),
    )


async def _warm_up(ollama: OllamaClient, prompt: str, deadline: float) -> None:
    try:
        await generate_soap_draft(ollama, WARMUP_REQUEST, prompt, deadline)
    except ServiceError as error:
        if error.code == "ai_unavailable":
            raise SetupError("Ollama ne répond pas pendant l’appel de chauffe.") from None
        # A slow or off-schema warm-up still loaded the model: the cases will tell.


def _settings(options: Options) -> Settings:
    # The service token protects the HTTP API, which the runner does not use.
    return Settings(
        ai_service_token=secrets.token_hex(32),
        ollama_base_url=options.ollama_url,
        ollama_model=options.model,
        ollama_read_timeout=options.timeout_s,
        ai_draft_timeout=options.timeout_s,
    )


async def evaluate(
    options: Options,
    cases: Sequence[EvalCase],
    total_cases: int,
    out: TextIO = sys.stdout,
    transport: httpx.AsyncBaseTransport | None = None,
) -> tuple[Path, Path]:
    started_at = datetime.now(UTC)
    started = time.perf_counter()
    probe = OllamaProbe(options.ollama_url, transport)
    ollama = OllamaClient(_settings(options), transport)
    try:
        installed = await probe.installed(options.model)
        if installed is None:
            raise SetupError(f"Ollama injoignable à {options.ollama_url}.")
        if not installed:
            raise SetupError(
                f"Modèle {options.model} absent : lancez « ollama pull {options.model} »."
            )
        prompt = load_prompt(SOAP_PROMPT_VERSION)
        if options.warmup:
            print(f"Chauffe du modèle {options.model}…", file=out, flush=True)
            await _warm_up(ollama, prompt, options.timeout_s)
        stop = asyncio.Event()
        sampler = asyncio.create_task(
            sample_peak(probe, options.model, stop, options.sample_interval_s)
        )
        results: list[CaseResult] = []
        try:
            for index, case in enumerate(cases, start=1):
                result = await run_case(ollama, case, prompt, options.timeout_s)
                results.append(result)
                seconds = f"{result.duration_ms / 1000:.1f}".replace(".", ",")
                print(
                    f"[{index}/{len(cases)}] {case.id} {result.outcome} {seconds} s",
                    file=out,
                    flush=True,
                )
        finally:
            stop.set()
            peak = await sampler
        info = RunInfo(
            model=options.model,
            model_version=await ollama.model_version(),
            prompt_version=SOAP_PROMPT_VERSION,
            started_at=started_at,
            duration_s=time.perf_counter() - started,
            timeout_s=options.timeout_s,
            warmup=options.warmup,
            cases_run=len(results),
            cases_total=total_cases,
        )
        return write_reports(options.output, info, results, summarise(results, peak))
    finally:
        await ollama.aclose()
        await probe.aclose()


def _case_ids(value: str) -> list[str]:
    return [item.strip() for item in value.split(",") if item.strip()]


def _positive(value: str) -> int:
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("entier positif attendu")
    return number


def parse_args(argv: Sequence[str] | None = None) -> Options:
    parser = argparse.ArgumentParser(
        prog="python -m eval.runner", description="Évaluation du module IA (cahier §7.5)."
    )
    parser.add_argument("--model", default=DEFAULT_MODEL, help="modèle Ollama, ex. ministral-3:3b")
    parser.add_argument(
        "--ollama-url", default=os.environ.get("OLLAMA_BASE_URL") or DEFAULT_OLLAMA_URL
    )
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="dossier du rapport")
    parser.add_argument("--timeout", type=float, default=DEFAULT_TIMEOUT_S, help="secondes par cas")
    parser.add_argument("--limit", type=_positive, help="ne lancer que les N premiers cas")
    parser.add_argument("--cases", type=_case_ids, help="identifiants séparés par des virgules")
    parser.add_argument("--no-warmup", action="store_true", help="sans appel de chauffe")
    args = parser.parse_args(argv)
    if args.timeout <= 0:
        parser.error("--timeout doit être positif")
    return Options(
        model=args.model,
        ollama_url=args.ollama_url,
        output=args.output,
        timeout_s=args.timeout,
        warmup=not args.no_warmup,
        case_ids=args.cases or None,
        limit=args.limit,
    )


def main(
    argv: Sequence[str] | None = None,
    out: TextIO = sys.stdout,
    transport: httpx.AsyncBaseTransport | None = None,
) -> int:
    options = parse_args(argv)
    all_cases = load_cases()
    try:
        cases = select_cases(all_cases, options.case_ids, options.limit)
    except ValueError as error:
        print(f"eval-ai : {error}", file=out)
        return EXIT_SETUP_ERROR
    try:
        markdown, raw = asyncio.run(evaluate(options, cases, len(all_cases), out, transport))
    except SetupError as error:
        print(f"eval-ai : {error}", file=out)
        return EXIT_SETUP_ERROR
    print(f"Rapport : {markdown}\nRéponses brutes : {raw}", file=out)
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
