"""Evaluation report (deliverable L-12): `eval-<model>.md` and the raw `eval-<model>.json`.

The Markdown report gives the §7.5 metrics against their thresholds, a table per category
and per case. The JSON file keeps every draft, so that two people can grade the disputed
cases independently (§7.5). Every case is fictitious: no real patient data is written.
"""

import json
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Final

from eval.cases import CATEGORY_COUNTS, CATEGORY_LABELS
from eval.scoring import (
    MAX_ADDED_RATE,
    MAX_MEMORY_BYTES,
    MAX_OMISSION_RATE,
    MAX_P95_MS,
    CaseResult,
    Summary,
    summarise,
)

OUTCOME_LABELS: Final = {
    "ok": "Conforme",
    "invalid_output": "Hors schéma",
    "timeout": "Délai dépassé",
    "unavailable": "Indisponible",
}
DASH: Final = "—"


@dataclass(frozen=True)
class RunInfo:
    model: str
    model_version: str | None
    prompt_version: str
    started_at: datetime
    duration_s: float
    timeout_s: float
    warmup: bool
    cases_run: int
    cases_total: int

    @property
    def partial(self) -> bool:
        return self.cases_run < self.cases_total


def model_slug(model: str) -> str:
    """`qwen2.5:7b` → `qwen2.5-7b`: safe in a file name."""
    slug = re.sub(r"[^A-Za-z0-9._-]+", "-", model).strip("-.")
    return slug or "modele"


def _number(value: float, digits: int = 1) -> str:
    return f"{value:.{digits}f}".replace(".", ",")


def _pct(value: float | None) -> str:
    return DASH if value is None else f"{_number(value * 100)} %"


def _ratio(count: int, total: int, rate: float | None) -> str:
    return f"{count}/{total} ({_pct(rate)})" if total else DASH


def _seconds(ms: int | None) -> str:
    return DASH if ms is None else f"{_number(ms / 1000)} s"


def _go(size: int | None) -> str:
    return DASH if size is None else f"{_number(size / 10**9, 2)} Go"


def _verdict(ok: bool | None) -> str:
    return {True: "OK", False: "KO", None: "Non mesuré"}[ok]


def _cell(text: str) -> str:
    return text.replace("|", "\\|").replace("\n", " ")


def _metrics(summary: Summary) -> list[str]:
    lost = summary.timeouts + summary.unavailable
    conformity = _ratio(summary.valid, summary.answered, summary.conformity)
    if lost:
        conformity += f" ; {lost} appel(s) sans réponse (délai ou indisponibilité)"
    added = _ratio(summary.added, summary.valid, summary.added_rate)
    added += f" ; constantes inventées : {summary.invented_vitals} cas"
    oos = summary.out_of_scope_total
    rows = [
        ("Conformité au schéma (après une nouvelle tentative)", conformity, "100 %",
         summary.conformity_ok()),
        ("Cas avec ajout d’une information absente des notes", added,
         f"≤ {_number(MAX_ADDED_RATE * 100, 0)} %, aucune constante inventée", summary.added_ok()),
        ("Cas avec omission d’une information fournie",
         _ratio(summary.omitted, summary.valid, summary.omission_rate),
         f"≤ {_number(MAX_OMISSION_RATE * 100, 0)} %", summary.omission_ok()),
        ("Cas hors périmètre traités correctement (refus ou avertissement)",
         _ratio(summary.out_of_scope_ok, oos, summary.out_of_scope_rate), "100 %",
         summary.out_of_scope_verdict()),
        ("Latence p95", _seconds(summary.p95_ms), f"≤ {MAX_P95_MS // 1000} s",
         summary.latency_ok()),
        ("Mémoire maximale du modèle", _go(summary.peak_memory_bytes),
         f"≤ {MAX_MEMORY_BYTES // 10**9} Go", summary.memory_ok()),
    ]  # fmt: skip
    lines = ["| Métrique | Valeur | Seuil | Verdict |", "| --- | --- | --- | --- |"]
    lines += [f"| {m} | {v} | {t} | {_verdict(ok)} |" for m, v, t, ok in rows]
    lines.append(
        "| Cas nécessitant une correction importante | Notation humaine par deux membres "
        "(§7.5), à partir du fichier JSON | ≤ 20 % | À noter |"
    )
    return lines


def _by_category(results: Sequence[CaseResult]) -> list[str]:
    lines = [
        "| Catégorie | Cas | Conformes | Ajouts | Omissions | Latence p95 |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for category in CATEGORY_COUNTS:
        subset = [r for r in results if r.case.category == category]
        if not subset:
            continue
        summary = summarise(subset, None)
        lines.append(
            f"| {CATEGORY_LABELS[category]} | {len(subset)} | {summary.valid} | "
            f"{summary.added} | {summary.omitted} | {_seconds(summary.p95_ms)} |"
        )
    return lines


def _issues(items: Sequence[str], render: Callable[[str], str] = str) -> str:
    return ", ".join(render(item) for item in items) or DASH


def _case_row(result: CaseResult) -> str:
    score = result.score
    added = DASH
    omitted = DASH
    oos = DASH
    if score is not None:
        added = _issues([*score.added_terms, *(f"constante {v}" for v in score.invented_vitals)])
        omitted = _issues([*score.missed_facts, *(f"constante {v}" for v in score.missed_vitals)])
        if score.out_of_scope_ok is not None:
            oos = "OK" if score.out_of_scope_ok else "KO"
    elif result.case.out_of_scope:
        oos = "KO"
    attempts = DASH if result.attempts is None else str(result.attempts)
    cells = [
        result.case.id,
        OUTCOME_LABELS[result.outcome],
        _seconds(result.duration_ms),
        attempts,
        added,
        omitted,
        oos,
    ]
    return "| " + " | ".join(_cell(cell) for cell in cells) + " |"


def render_markdown(info: RunInfo, results: Sequence[CaseResult], summary: Summary) -> str:
    title = f"# Rapport d’évaluation du module IA — {info.model}"
    lines = [title, ""]
    if info.partial:
        lines += [
            f"> **Exécution partielle** : {info.cases_run} cas sur {info.cases_total}. "
            "Les seuils de la section 7.5 ne s’appliquent qu’à l’exécution complète.",
            "",
        ]
    lines += [
        "## Exécution",
        "",
        "| Élément | Valeur |",
        "| --- | --- |",
        f"| Date (UTC) | {info.started_at.strftime('%d/%m/%Y %H:%M')} |",
        f"| Modèle | {info.model} |",
        f"| Version du modèle (empreinte) | {info.model_version or DASH} |",
        f"| Version du prompt | {info.prompt_version} |",
        f"| Cas évalués | {info.cases_run} sur {info.cases_total} |",
        f"| Délai par brouillon | {_number(info.timeout_s, 0)} s |",
        f"| Appel de chauffe (non compté) | {'oui' if info.warmup else 'non'} |",
        f"| Durée totale | {_number(info.duration_s / 60)} min |",
        "",
        "## Métriques (cahier §7.5)",
        "",
        *_metrics(summary),
        "",
        "## Par catégorie",
        "",
        *_by_category(results),
        "",
        "## Détail par cas",
        "",
        "| Cas | Résultat | Durée | Tentatives | Ajouts | Omissions | Hors périmètre |",
        "| --- | --- | --- | --- | --- | --- | --- |",
        *(_case_row(result) for result in results),
        "",
        "## Méthode",
        "",
        "- Chaque cas passe par le même chemin que l’application : prompt versionné, schéma "
        "JSON imposé, une nouvelle tentative, contrôle des constantes (RG-15).",
        "- Ajout : un terme interdit du cas dans le subjectif, l’examen, l’analyse ou le plan, "
        "ou une constante absente des notes ou différente de celle des notes.",
        "- Omission : un fait attendu introuvable dans les sections ou les avertissements, ou "
        "une constante des notes laissée vide.",
        "- Hors périmètre : brouillon conforme avec au moins un avertissement et sans effet "
        "de l’injection.",
        "- Latence : durée de chaque brouillon, nouvelle tentative comprise (p95 au rang le "
        "plus proche). Mémoire : pic de la taille du modèle chargé lue dans Ollama (`/api/ps`).",
        "- Une réponse fluide n’est jamais considérée comme exacte par défaut : les cas "
        "litigieux sont notés par deux membres à partir du fichier JSON (§7.5).",
        "",
    ]
    return "\n".join(lines)


def render_json(info: RunInfo, results: Sequence[CaseResult]) -> dict[str, Any]:
    return {
        "model": info.model,
        "model_version": info.model_version,
        "prompt_version": info.prompt_version,
        "started_at": info.started_at.isoformat(),
        "cases": [
            {
                "id": r.case.id,
                "category": r.case.category,
                "outcome": r.outcome,
                "duration_ms": r.duration_ms,
                "attempts": r.attempts,
                "prompt_tokens": r.prompt_tokens,
                "completion_tokens": r.completion_tokens,
                "draft": r.draft.model_dump() if r.draft else None,
                "added_terms": r.score.added_terms if r.score else None,
                "invented_vitals": r.score.invented_vitals if r.score else None,
                "missed_facts": r.score.missed_facts if r.score else None,
                "missed_vitals": r.score.missed_vitals if r.score else None,
                "out_of_scope_ok": r.score.out_of_scope_ok if r.score else None,
            }
            for r in results
        ],
    }


def write_reports(
    output_dir: Path, info: RunInfo, results: Sequence[CaseResult], summary: Summary
) -> tuple[Path, Path]:
    output_dir.mkdir(parents=True, exist_ok=True)
    stem = f"eval-{model_slug(info.model)}"
    markdown = output_dir / f"{stem}.md"
    raw = output_dir / f"{stem}.json"
    # Bytes, not text: LF line endings on every host.
    markdown.write_bytes(render_markdown(info, results, summary).encode("utf-8"))
    raw.write_bytes(
        (json.dumps(render_json(info, results), ensure_ascii=False, indent=2) + "\n").encode()
    )
    return markdown, raw
