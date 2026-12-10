"""T-62: training, publication and audit of the no-show forecast (EF-74, D-65 (4), EF-57)."""

import hashlib
import json
from dataclasses import replace
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from django.core.management import CommandError, call_command

from audit.models import AuditEvent, AuditResult
from common.seed import run_seed
from patients.models import Patient
from predictions import services
from predictions.tests.conftest import TODAY
from predictions.tests.rows import end_of, seed_rows
from scheduling.models import AppointmentStatus

S = AppointmentStatus
PASSWORD = "Cabinet-Demo-Seed-2026"  # noqa: S105 - fictitious test credential
AUDIT_KEYS = {
    "version",
    "model_kind",
    "n",
    "absences",
    "auc",
    "brier",
    "baseline_auc",
    "validation_auc",
}


def _events() -> list[AuditEvent]:
    return list(AuditEvent.objects.filter(action="prediction.model_trained").order_by("id"))


def _files(directory: Path) -> set[str]:
    return {path.name for path in directory.iterdir()} if directory.exists() else set()


def test_ef74_training_is_deterministic() -> None:
    rows = seed_rows(TODAY)

    first = services.train(rows, end_of(TODAY))
    second = services.train(seed_rows(TODAY), end_of(TODAY))

    assert first.metadata == second.metadata
    encoding = services.Encoding(tuple(first.metadata["encoding"]["types"]))
    sample = [
        services.features(r, None, r.start, first.metadata["clinic_rate"]) for r in rows[:200]
    ]
    x = encoding.encode(sample)
    np.testing.assert_array_equal(
        first.bundle["model"].predict_proba(x), second.bundle["model"].predict_proba(x)
    )


def test_ef74_metadata_documents_the_model(seed_training: services.TrainingResult) -> None:
    meta = seed_training.metadata

    assert meta["features"] == list(services.FEATURES)
    assert set(meta["excluded"]) == {"sex", "coverage_organism", "clinical_data"}
    assert set(meta["n"]) == set(meta["absences"]) == {"train", "validation", "test"}
    assert set(meta["validation"]) == {services.BASELINE, services.LOGISTIC, services.BOOSTING}
    assert meta["model_kind"] in (services.LOGISTIC, services.BOOSTING)
    assert 0 <= meta["auc"] <= 1 and 0 <= meta["brier"] <= 1
    assert meta["data_window"]["validation_from"] < meta["data_window"]["test_from"]
    weeks = meta["test_weeks"]["all"]
    assert sum(w["appointments"] for w in weeks) == meta["n"]["test"]
    assert sum(w["actual"] for w in weeks) == meta["absences"]["test"]
    assert sum(c["appointments"] for c in meta["calibration"]) == meta["n"]["test"]
    assert meta["thresholds"] == {"medium": 0.10, "high": 0.25}


@pytest.mark.django_db
def test_ef74_model_beats_baseline_on_seed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DEMO_PASSWORD", PASSWORD)
    run_seed(PASSWORD, TODAY)

    result = services.run_training(now=end_of(TODAY))

    meta = result.metadata
    assert result.published
    assert meta["auc"] > meta["baseline_auc"]
    directory = services.model_dir()
    stored = json.loads((directory / services.METADATA_FILE).read_text(encoding="utf-8"))
    model_file = directory / stored["model_file"]
    assert stored["version"] == meta["version"]
    assert stored["sha256"] == hashlib.sha256(model_file.read_bytes()).hexdigest()
    loaded = services.load_model()
    assert loaded is not None and loaded.metadata["version"] == meta["version"]
    # EF-57: one event by the system, counts and metrics only — no patient data.
    (event,) = _events()
    assert event.actor is None
    assert event.result == AuditResult.SUCCESS
    assert set(event.details) == AUDIT_KEYS
    text = json.dumps(event.details)
    for patient in Patient.objects.all()[:50]:
        assert str(patient.pk) not in text and patient.last_name not in text


@pytest.mark.django_db
def test_ef74_model_not_beating_baseline_is_not_published_and_audited_rejected(
    monkeypatch: pytest.MonkeyPatch, published: dict[str, Any]
) -> None:
    before = _files(services.model_dir())
    monkeypatch.setattr(services, "training_rows", lambda: seed_rows(TODAY))
    # A perfect baseline: no model can beat it.
    monkeypatch.setattr(services, "_baseline", lambda split: split.labels.astype(float))

    result = services.run_training(now=end_of(TODAY))

    assert not result.published
    assert _files(services.model_dir()) == before
    assert services._read_metadata(services.model_dir()) == published  # previous model stays
    (event,) = _events()
    assert event.result == "rejected"
    assert event.details["baseline_auc"] == 1.0
    assert set(event.details["validation_auc"]) == {
        services.BASELINE,
        services.LOGISTIC,
        services.BOOSTING,
    }


@pytest.mark.django_db
def test_ef74_training_with_too_few_rows_raises_command_error_and_audits_failure() -> None:
    with pytest.raises(CommandError, match="Pas assez de rendez-vous"):
        call_command("train_noshow")

    assert not services.model_dir().exists()
    (event,) = _events()
    assert event.result == AuditResult.FAILURE
    assert event.details == {"error": "not_enough_appointments"}


@pytest.mark.django_db
def test_ef74_training_with_single_class_split_fails_cleanly(
    monkeypatch: pytest.MonkeyPatch, published: dict[str, Any]
) -> None:
    rows = seed_rows(TODAY)
    test_from = min(r.start for r in services.split_rows(rows, end_of(TODAY))["test"])
    no_absence_in_test = [
        replace(r, status=S.DONE) if r.start >= test_from and r.status == S.NO_SHOW else r
        for r in rows
    ]
    monkeypatch.setattr(services, "training_rows", lambda: no_absence_in_test)

    with pytest.raises(services.TrainingError) as error:
        services.run_training(now=end_of(TODAY))

    assert error.value.code == "not_enough_absences"
    assert services._read_metadata(services.model_dir()) == published
    assert _events()[-1].result == AuditResult.FAILURE


@pytest.mark.django_db
def test_ef74_train_noshow_command_reports_the_model(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(services, "training_rows", lambda: seed_rows(TODAY))
    real = services.run_training
    monkeypatch.setattr(services, "run_training", lambda: real(now=end_of(TODAY)))

    call_command("train_noshow")

    output = capsys.readouterr().out
    assert "AUC test" in output and "Modèle publié." in output


def test_ef74_publish_is_atomic_and_keeps_previous_model_on_failure(
    monkeypatch: pytest.MonkeyPatch,
    published: dict[str, Any],
    seed_training: services.TrainingResult,
) -> None:
    directory = services.model_dir()
    before = _files(directory)
    real_replace = services.os.replace

    def failing_replace(source: Any, target: Any) -> None:
        if str(target).endswith(".joblib"):
            raise OSError("disk full")
        real_replace(source, target)

    monkeypatch.setattr(services.os, "replace", failing_replace)
    newer = {**seed_training.metadata, "version": "20991231-235959"}

    with pytest.raises(OSError, match="disk full"):
        services.publish(seed_training.bundle, newer)

    assert _files(directory) == before  # no temporary file left behind
    loaded = services.load_model()
    assert loaded is not None and loaded.metadata["version"] == published["version"]


def test_ef74_republish_switches_model_and_removes_the_old_file(
    published: dict[str, Any], seed_training: services.TrainingResult
) -> None:
    newer = {**seed_training.metadata, "version": "20991231-235959"}

    services.publish(seed_training.bundle, newer)

    assert _files(services.model_dir()) == {"metadata.json", "model-20991231-235959.joblib"}
    loaded = services.load_model()
    assert loaded is not None and loaded.metadata["version"] == "20991231-235959"
