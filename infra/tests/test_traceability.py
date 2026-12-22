"""scripts/traceability.py (T-60, L-09): requirement ID → tests matrix, generated from names."""

import importlib.util
import sys
from pathlib import Path
from types import ModuleType

import pytest

from conftest import ROOT


@pytest.fixture(scope="module")
def tr() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "traceability", ROOT / "scripts" / "traceability.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["traceability"] = module  # dataclasses resolve the module by name
    spec.loader.exec_module(module)
    return module


def test_l09_ids_from_python_test_name(tr: ModuleType) -> None:
    assert tr.ids_in("test_rg08_rejects_overlap_ef27_ef28") == {"RG-08", "EF-27", "EF-28"}
    assert tr.ids_in("test_enf26_route_label_is_template") == {"ENF-26"}
    assert tr.ids_in("test_ia5_minimization_ca2") == {"IA-05", "CA-02"}


def test_l09_ids_from_vitest_title(tr: ModuleType) -> None:
    assert tr.ids_in("ENF-10 /403 renders the forbidden page") == {"ENF-10"}
    assert tr.ids_in("test_ef25_agenda_is_lazy_loaded") == {"EF-25"}
    assert tr.ids_in("keeps the version (RG-26) and EF-56") == {"RG-26", "EF-56"}


def test_l09_vitest_each_tables_with_parentheses_are_read(tr: ModuleType) -> None:
    source = (
        "it.each(Object.entries(EXPECTED))('test_enf01_%s_opens_exactly_its_apps', (r) => {});\n"
        "it.each(Object.keys(TILES))(\n  'test_enf01_%s_launcher_shows_exactly_its_apps',\n"
        "  async (role) => {},\n);\n"
        'it.only("EF-11 list", () => {});\n'
        "const visit = (value) => value;\n"
    )

    assert tr.vitest_titles(source) == [
        "test_enf01_%s_opens_exactly_its_apps",
        "test_enf01_%s_launcher_shows_exactly_its_apps",
        "EF-11 list",
    ]
    assert tr.ids_in(tr.vitest_titles(source)[0]) == {"ENF-01"}


def test_l09_words_that_are_not_requirements_are_ignored(tr: ModuleType) -> None:
    assert tr.ids_in("test_cache_hit_ia_without_number") == set()
    assert (
        tr.ids_in("test_d28_only_nginx_publishes_ports") == set()
    )  # a decision, not a requirement
    assert tr.ids_in("test_ef_ia_m15_us02_obj08") == set()  # modules, user stories, objectives
    assert tr.ids_in("test_cef27_tef27x") == set()


def test_l09_cahier_requirements_are_parsed(tr: ModuleType) -> None:
    requirements = tr.parse_requirements(tr.CAHIER.read_text(encoding="utf-8"))
    families = {
        family: sum(1 for key in requirements if key.startswith(f"{family}-"))
        for family in tr.FAMILIES
    }
    assert families["EF"] >= 75 and families["RG"] >= 30 and families["CA"] == 14
    assert requirements["CA-14"].startswith("La campagne de chasse aux anomalies")
    assert "ENF-26" in requirements and "EF-74" in requirements
    assert requirements["EF-63"] == "Couverture du patient"  # Lot 2/3 rows: module column skipped


def test_l09_scan_finds_pytest_and_vitest_and_skips_dependencies(
    tr: ModuleType, tmp_path: Path
) -> None:
    (tmp_path / "backend" / "patients" / "tests").mkdir(parents=True)
    (tmp_path / "backend" / "patients" / "tests" / "test_api.py").write_text(
        "def test_ef10_create():\n    pass\n\n"
        "async def test_rg26_stale():\n    pass\n\n"
        "def helper():\n    pass\n",
        encoding="utf-8",
    )
    (tmp_path / "backend" / ".venv" / "lib").mkdir(parents=True)
    (tmp_path / "backend" / ".venv" / "lib" / "test_dep.py").write_text(
        "def test_ef01_dep():\n    pass\n"
    )
    (tmp_path / "frontend" / "src" / "app").mkdir(parents=True)
    (tmp_path / "frontend" / "src" / "app" / "x.spec.ts").write_text(
        "describe('patients', () => {\n"
        "  it('ENF-10 shows 404', () => {});\n"
        '  it("EF-11 list", () => {});\n'
        "});\n",
        encoding="utf-8",
    )
    (tmp_path / "frontend" / "src" / "node_modules").mkdir(parents=True)
    (tmp_path / "frontend" / "src" / "node_modules" / "y.spec.ts").write_text(
        "it('EF-01 dep', () => {});\n"
    )

    names = {(ref.path, ref.name) for ref in tr.find_tests(tmp_path)}

    assert names == {
        ("backend/patients/tests/test_api.py", "test_ef10_create"),
        ("backend/patients/tests/test_api.py", "test_rg26_stale"),
        ("frontend/src/app/x.spec.ts", "patients"),
        ("frontend/src/app/x.spec.ts", "ENF-10 shows 404"),
        ("frontend/src/app/x.spec.ts", "EF-11 list"),
    }


def test_l09_matrix_lists_tests_per_requirement_and_the_uncovered_ones(tr: ModuleType) -> None:
    requirements = {"EF-01": "Connexion", "EF-02": "Déconnexion", "RG-08": "Pas de | chevauchement"}
    tests = [
        tr.TestRef("b/test_a.py", "test_ef01_login_rg08"),
        tr.TestRef("f/a.spec.ts", "EF-01 form"),
    ]

    matrix = tr.build_matrix(requirements, [*tests, tr.TestRef("b/test_b.py", "test_ef99_unknown")])
    report = tr.render(requirements, matrix, total_tests=3)

    assert [ref.name for ref in matrix["EF-01"]] == ["test_ef01_login_rg08", "EF-01 form"]
    assert matrix["EF-02"] == [] and "EF-99" not in matrix
    assert (
        "| EF-02 | Déconnexion |" in report.split("## Exigences sans test nommé")[1].split("## ")[0]
    )
    assert "| EF-01 | Connexion | 2 |" in report
    assert "Pas de \\| chevauchement" in report  # a pipe in a title does not break the table
    assert "| **Total** | **3** | **2** | **67 %** |" in report


def test_l09_report_is_deterministic(tr: ModuleType, tmp_path: Path) -> None:
    first, second = tmp_path / "a.md", tmp_path / "b.md"
    assert tr.main(["--out", str(first)]) == 0
    assert tr.main(["--out", str(second)]) == 0
    assert first.read_bytes() == second.read_bytes()
    assert first.read_text(encoding="utf-8").startswith("# Matrice de traçabilité")
