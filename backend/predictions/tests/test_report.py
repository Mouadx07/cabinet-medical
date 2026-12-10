"""T-63: the training report `prevision-absences.md` (EF-74, D-65, §8.2)."""

from typing import Any

import pytest
from django.core.management import call_command

from predictions import services
from predictions.tests.conftest import TODAY
from predictions.tests.rows import end_of, seed_rows

SECTIONS = (
    "# Prévision des absences — rapport d’entraînement",
    "## Données",
    "## Variables",
    "## Modèles comparés",
    "## Comparaison à la référence",
    "## Calibration",
    "## Principaux facteurs",
    "## Limites",
)


def test_ef74_report_has_every_section(seed_training: services.TrainingResult) -> None:
    meta = seed_training.metadata

    report = services.report_markdown(meta, published=True)

    positions = [report.index(section) for section in SECTIONS]
    assert positions == sorted(positions)
    # Data window and counts.
    assert services._day(meta["data_window"]["first"]) in report
    assert services._day(meta["data_window"]["test_from"]) in report
    assert services._day("2026-12-07") == "07/12/2026"
    assert f"| Test | {meta['n']['test']} | {meta['absences']['test']} |" in report
    # Every feature, and the excluded fields with their reason.
    for name in services.FEATURES:
        assert f"`{name}`" in report
    assert "| Sexe | Non-discrimination (D-65) |" in report
    assert "| Couverture (organisme) | Non-discrimination (D-65) |" in report
    assert "Toute donnée clinique | Minimisation, données cliniques (D-11)" in report
    # The three models' AUC and Brier, and the baseline comparison on test.
    for kind in (services.BASELINE, services.LOGISTIC, services.BOOSTING):
        assert f"| {services.MODEL_LABELS[kind]} | " in report
    assert services._num(meta["auc"], 3) in report
    assert services._num(meta["baseline_auc"], 3) in report
    assert "**Modèle publié**" in report
    # Calibration by decile and top factors.
    assert report.count("\n| ") >= len(meta["calibration"])
    assert services.FEATURE_LABELS[meta["importance"][0]["feature"]] in report


def test_ef74_report_states_limits_cndp_and_no_automatic_decision(
    seed_training: services.TrainingResult,
) -> None:
    report = services.report_markdown(seed_training.metadata, published=False)

    limits = report[report.index("## Limites") :]
    assert "Données fictives" in limits and "réentraîné sur les données réelles" in limits
    assert "CNDP" in limits and "information des patients" in limits
    assert "Aucune décision automatique" in limits and "n’annule" in limits
    assert "**Modèle rejeté**" in report and "le modèle précédent" in report
    assert "\r" not in report


def test_ef74_metadata_importance_lists_top_factors_without_clinical_fields(
    seed_training: services.TrainingResult,
) -> None:
    importance = seed_training.metadata["importance"]

    assert 0 < len(importance) <= services.TOP_IMPORTANCE
    assert {item["feature"] for item in importance} <= set(services.FEATURES)
    shares = [item["share"] for item in importance]
    assert shares == sorted(shares, reverse=True)
    assert all(0 < share <= 1 for share in shares)
    assert set(importance[0]) == {"feature", "share"}


def test_ef74_report_without_importance_still_renders(
    seed_training: services.TrainingResult,
) -> None:
    meta: dict[str, Any] = {**seed_training.metadata}
    del meta["importance"]  # a model published before T-63

    assert "Non calculés pour ce modèle." in services.report_markdown(meta, published=True)


@pytest.mark.django_db
@pytest.mark.parametrize("beats_baseline", [True, False])
def test_ef74_train_noshow_writes_report_to_volume(
    monkeypatch: pytest.MonkeyPatch, beats_baseline: bool
) -> None:
    monkeypatch.setattr(services, "training_rows", lambda: seed_rows(TODAY))
    real_train = services.train

    def train(rows: Any, now: Any) -> services.TrainingResult:
        result = real_train(rows, now)
        result.published = beats_baseline
        return result

    monkeypatch.setattr(services, "train", train)
    real = services.run_training
    monkeypatch.setattr(services, "run_training", lambda: real(now=end_of(TODAY)))

    call_command("train_noshow")

    target = services.report_path()
    content = target.read_bytes().decode("utf-8")
    assert content.startswith("# Prévision des absences")
    assert b"\r\n" not in target.read_bytes()
    assert ("**Modèle publié**" in content) is beats_baseline
    assert not [p for p in target.parent.iterdir() if p.name.endswith(".tmp")]
