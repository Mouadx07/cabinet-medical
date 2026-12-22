"""Traceability matrix (T-60, L-09): requirement ID → the automated tests that prove it.

the coding conventions §8 names every test after the requirements it proves (`test_rg08_rejects_overlap`,
Vitest `it('ENF-10 /403 renders the forbidden page')`). This script reads the requirement
tables of `docs/cahier-des-charges.md` (EF, RG, ENF, IA, CA), finds every test of the repo
(pytest functions of backend/, ai-service/, infra/ and e2e/, Vitest titles of frontend/), and
writes `docs/reports/tracabilite.md`: per requirement, the number of tests and their list, then
the requirements no test names.

The output is deterministic (sorted, no date) so a regeneration only changes when a test or a
requirement changes. Standard library only.

Usage: python scripts/traceability.py [--out docs/reports/tracabilite.md]   (make traceability)
"""

from __future__ import annotations

import argparse
import re
import sys
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CAHIER = ROOT / "docs" / "cahier-des-charges.md"
DEFAULT_OUT = ROOT / "docs" / "reports" / "tracabilite.md"

#: Requirement families of the matrix, in display order, with their French heading.
FAMILIES: dict[str, str] = {
    "EF": "Exigences fonctionnelles (EF)",
    "RG": "Règles de gestion (RG)",
    "ENF": "Exigences non fonctionnelles (ENF)",
    "IA": "Exigences du module IA (IA)",
    "CA": "Critères d’acceptation (CA)",
}
_FAMILY = "|".join(sorted(FAMILIES, key=len, reverse=True))  # ENF before EF

#: Folders scanned for tests, and folders never entered (dependencies, caches).
PYTHON_ROOTS = ("backend", "ai-service", "infra", "e2e")
FRONTEND_ROOT = "frontend/src"
SKIPPED_DIRS = frozenset(
    {
        ".venv",
        "venv",
        "node_modules",
        "site-packages",
        "__pycache__",
        ".mypy_cache",
        ".pytest_cache",
        "dist",
    }
)

# Lot 2/3 rows carry their module first (`| EF-63 | M-14 | Couverture du patient | … |`).
_REQUIREMENT_ROW = re.compile(
    rf"^\|\s*({_FAMILY})-(\d+)\s*\|\s*(?:M-\d+\s*\|\s*)?([^|]+?)\s*\|", re.MULTILINE
)
_PY_TEST = re.compile(r"^\s*(?:async\s+)?def\s+(test_\w+)\s*\(", re.MULTILINE)
_TS_CALL = re.compile(r"\b(?:it|test|describe)((?:\.(?:each|only|skip|todo|concurrent))*)")
_TS_TITLE = re.compile(r"\s*\(\s*(['\"`])(.+?)(?<!\\)\1", re.DOTALL)
_HYPHEN_ID = re.compile(rf"(?<![A-Za-z0-9])({_FAMILY})-(\d{{1,3}})(?![0-9])", re.IGNORECASE)
_TOKEN_ID = re.compile(rf"^({_FAMILY})(\d{{1,3}})$", re.IGNORECASE)


@dataclass(frozen=True, order=True)
class TestRef:
    """One automated test: repo-relative file (POSIX) and its name or title."""

    path: str
    name: str

    def label(self) -> str:
        return f"`{self.path}` · {self.name}"


def normalize(family: str, number: str) -> str:
    """`ef`, `8` → `EF-08` (the cahier's two-digit format)."""
    return f"{family.upper()}-{int(number):02d}"


def ids_in(name: str) -> set[str]:
    """Requirement IDs cited by a test name or title.

    Two spellings: hyphenated anywhere (`ENF-10 /403 …`, `… (RG-26)`) and one underscore- or
    space-separated token (`test_rg08_…`, `test_ef27_ef28_…`). A token must be exactly a family
    and a number, so `cache`, `ia_without_number` or `d28` (a decision) are not requirements.
    """
    found = {normalize(family, number) for family, number in _HYPHEN_ID.findall(name)}
    for token in re.split(r"[^A-Za-z0-9]+", name):
        match = _TOKEN_ID.match(token)
        if match:
            found.add(normalize(match.group(1), match.group(2)))
    return found


def parse_requirements(text: str) -> dict[str, str]:
    """`{ID: title}` from the requirement tables of the cahier (first row wins)."""
    requirements: dict[str, str] = {}
    for family, number, title in _REQUIREMENT_ROW.findall(text):
        requirements.setdefault(normalize(family, number), title.replace("\\_", "_"))
    return requirements


def _skip_parentheses(text: str, start: int) -> int | None:
    """Index just after the balanced `( … )` that opens at `start`, None if there is none."""
    if start >= len(text) or text[start] != "(":
        return None
    depth = 0
    for index in range(start, len(text)):
        depth += {"(": 1, ")": -1}.get(text[index], 0)
        if depth == 0:
            return index + 1
    return None


def vitest_titles(text: str) -> list[str]:
    """Titles of `it`, `test` and `describe` calls, `.each(…)` tables included even when the
    table holds parentheses (`it.each(Object.entries(EXPECTED))('test_enf01_%s_…', …)`)."""
    titles = []
    for call in _TS_CALL.finditer(text):
        position: int | None = call.end()
        if ".each" in call.group(1):
            position = _skip_parentheses(text, call.end())
        if position is None:
            continue
        title = _TS_TITLE.match(text, position)
        if title:
            titles.append(" ".join(title.group(2).split()))
    return titles


def _walk(root: Path, suffixes: tuple[str, ...]) -> Iterator[Path]:
    if not root.is_dir():
        return
    for entry in sorted(root.iterdir()):
        if entry.is_dir():
            if entry.name not in SKIPPED_DIRS and not entry.name.startswith("."):
                yield from _walk(entry, suffixes)
        elif entry.name.endswith(suffixes):
            yield entry


def _is_python_test_file(path: Path) -> bool:
    return path.name.startswith("test") and path.suffix == ".py"


def find_tests(root: Path = ROOT) -> list[TestRef]:
    """Every pytest function and Vitest title of the repo, sorted."""
    refs: set[TestRef] = set()
    for folder in PYTHON_ROOTS:
        for path in _walk(root / folder, (".py",)):
            if _is_python_test_file(path):
                rel = path.relative_to(root).as_posix()
                refs.update(
                    TestRef(rel, name)
                    for name in _PY_TEST.findall(path.read_text(encoding="utf-8"))
                )
    for path in _walk(root / FRONTEND_ROOT, (".spec.ts",)):
        rel = path.relative_to(root).as_posix()
        refs.update(
            TestRef(rel, title) for title in vitest_titles(path.read_text(encoding="utf-8"))
        )
    return sorted(refs)


def build_matrix(
    requirements: dict[str, str], tests: Iterable[TestRef]
) -> dict[str, list[TestRef]]:
    """`{ID: [tests]}` for every requirement of the cahier (empty list when no test names it).

    IDs cited by a test but absent from the cahier are ignored (typos show up as uncovered).
    """
    matrix: dict[str, list[TestRef]] = {requirement: [] for requirement in requirements}
    for test in tests:
        for requirement in ids_in(test.name):
            if requirement in matrix:
                matrix[requirement].append(test)
    return {requirement: sorted(refs) for requirement, refs in matrix.items()}


def _sort_key(requirement: str) -> tuple[int, int]:
    family, number = requirement.split("-")
    return list(FAMILIES).index(family), int(number)


def _cell(text: str) -> str:
    return text.replace("|", "\\|")


def render(requirements: dict[str, str], matrix: dict[str, list[TestRef]], total_tests: int) -> str:
    """The Markdown report (French, like every report of docs/reports/)."""
    ordered = sorted(matrix, key=_sort_key)
    lines = [
        "# Matrice de traçabilité — exigences → tests (L-09)",
        "",
        "Générée par `make traceability` (`scripts/traceability.py`) à partir des noms des tests :",
        "chaque test cite les exigences qu’il prouve (`test_rg08_…`, `it('ENF-10 …')`,"
        " the coding conventions §8).",
        "Ne pas modifier à la main : relancer la commande.",
        "",
        f"Tests analysés : **{total_tests}** (pytest : backend, service IA, infrastructure,"
        " bout en bout ; Vitest : frontend).",
        "",
        "## Synthèse",
        "",
        "| Famille | Exigences | Couvertes par au moins un test | Couverture |",
        "| --- | ---: | ---: | ---: |",
    ]
    all_total = all_covered = 0
    for family, heading in FAMILIES.items():
        ids = [requirement for requirement in ordered if requirement.startswith(f"{family}-")]
        covered = sum(1 for requirement in ids if matrix[requirement])
        all_total += len(ids)
        all_covered += covered
        share = f"{100 * covered / len(ids):.0f} %" if ids else "—"
        lines.append(f"| {heading} | {len(ids)} | {covered} | {share} |")
    share = f"{100 * all_covered / all_total:.0f} %" if all_total else "—"
    lines += [f"| **Total** | **{all_total}** | **{all_covered}** | **{share}** |", ""]

    uncovered = [requirement for requirement in ordered if not matrix[requirement]]
    lines += ["## Exigences sans test nommé", ""]
    if uncovered:
        lines += [
            "Aucun test ne cite ces exigences dans son nom. Le rapport de recette"
            " (`docs/reports/rapport-recette.md`) indique pour chacune la preuve retenue"
            " (autre document, contrôle manuel) ou qu’elle n’est pas réalisée (Lot 3).",
            "",
            "| Exigence | Intitulé |",
            "| --- | --- |",
        ]
        lines += [
            f"| {requirement} | {_cell(requirements[requirement])} |" for requirement in uncovered
        ]
    else:
        lines.append("Aucune : chaque exigence est citée par au moins un test.")
    lines.append("")

    for family, heading in FAMILIES.items():
        lines += [
            f"## {heading}",
            "",
            "| Exigence | Intitulé | Tests | Liste |",
            "| --- | --- | ---: | --- |",
        ]
        for requirement in ordered:
            if not requirement.startswith(f"{family}-"):
                continue
            refs = matrix[requirement]
            listing = "<br>".join(_cell(ref.label()) for ref in refs) if refs else "—"
            lines.append(
                f"| {requirement} | {_cell(requirements[requirement])} | {len(refs)} | {listing} |"
            )
        lines.append("")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="fichier Markdown écrit")
    args = parser.parse_args(argv)
    requirements = parse_requirements(CAHIER.read_text(encoding="utf-8"))
    tests = find_tests(ROOT)
    matrix = build_matrix(requirements, tests)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(render(requirements, matrix, len(tests)), encoding="utf-8", newline="\n")
    covered = sum(1 for refs in matrix.values() if refs)
    print(
        f"Matrice : {args.out.relative_to(ROOT) if args.out.is_relative_to(ROOT) else args.out}"
        f" - {covered}/{len(matrix)} exigences couvertes, {len(tests)} tests."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
