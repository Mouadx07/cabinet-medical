"""No-show forecast (EF-74, M-21, D-65): features, training, model artifact and scoring.

Features (D-65 (2)): scheduling data only, the allow-list `FEATURES`; `FEATURE_SOURCES` names
the model field each one is computed from. Excluded on purpose (D-65 (3)): sex and coverage
(non-discrimination) and every clinical table or field (D-11): rows are read with `.values()`
from the appointment, its type and three non-clinical patient fields, nothing else.

History features (past appointments, smoothed past no-show rate, first visit, days since the
last visit) only use the patient's Terminé / Absent appointments that started strictly before
the reference time: the appointment's own start in training, now when scoring. Labels:
Absent = 1, Terminé = 0; Annulé is left out.

Training (D-65 (4)): temporal split on the finished appointments — test = the last 4 weeks,
validation = the 4 weeks before, training = everything earlier. The baseline (the smoothed past
no-show rate) is compared with a logistic regression and a HistGradientBoosting; the best on
validation is refit on training + validation with calibrated probabilities (sigmoid,
time-ordered folds) and scored once on test. It is published only if its test AUC beats the
baseline's; otherwise nothing is written and the previous model, if any, stays.

Artifact: `ML_MODELS_DIR/noshow/` holds `model-<version>.joblib` and `metadata.json` (written
last, atomically: the switch to a new model). The metadata carries the SHA-256 of the model
file, checked before loading; a missing, unreadable or tampered artifact means « no model »,
never an error (EF-74).

Display (D-65 (5)): a probability, a level and the top 3 factors that raise the risk, as French
labels with no clinical content; nothing here changes an appointment.
"""

import hashlib
import io
import json
import logging
import math
import os
import re
import uuid
from bisect import bisect_left
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from statistics import median
from typing import Any, Final

import joblib
import numpy as np
from django.conf import settings
from django.db.models import QuerySet
from django.utils import timezone
from sklearn.base import clone
from sklearn.calibration import CalibratedClassifierCV
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, roc_auc_score
from sklearn.model_selection import TimeSeriesSplit
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from audit import services as audit
from audit.models import AuditAction, AuditResult
from common.errors import BusinessRuleError
from scheduling import services as scheduling
from scheduling.models import Appointment, AppointmentStatus

logger = logging.getLogger("medicab.predictions")

S = AppointmentStatus

# --- Features (EF-74, D-65 (2)) ------------------------------------------------------------

FEATURES: Final[tuple[str, ...]] = (
    "lead_days",
    "hour",
    "weekday",
    "appointment_type",
    "first_visit",
    "past_appointments",
    "past_no_show_rate",
    "days_since_last_visit",
    "age_band",
    "reminder_consent",
)
_APPOINTMENT = "scheduling.appointment"
_HISTORY = ((_APPOINTMENT, "patient"), (_APPOINTMENT, "start"), (_APPOINTMENT, "status"))
# (model label, field) each feature is computed from: never sex, coverage nor clinical data.
FEATURE_SOURCES: Final[dict[str, tuple[tuple[str, str], ...]]] = {
    "lead_days": ((_APPOINTMENT, "start"), (_APPOINTMENT, "created_at")),
    "hour": ((_APPOINTMENT, "start"),),
    "weekday": ((_APPOINTMENT, "start"),),
    "appointment_type": ((_APPOINTMENT, "type"), ("settings_app.appointmenttype", "label")),
    "first_visit": _HISTORY,
    "past_appointments": _HISTORY,
    "past_no_show_rate": _HISTORY,
    "days_since_last_visit": _HISTORY,
    "age_band": (("patients.patient", "birth_date"),),
    "reminder_consent": (("patients.patient", "reminder_consent"),),
}
CATEGORICAL: Final = frozenset({"weekday", "appointment_type", "age_band"})
WEEKDAYS: Final = ("lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche")
# (first age, last age, key): bands of the age on the day of the appointment.
AGE_BANDS: Final = ((0, 17, "0-17"), (18, 29, "18-29"), (30, 44, "30-44"), (45, 64, "45-64"))
OLDEST_BAND: Final = "65+"
AGE_BAND_LABELS: Final = {
    "0-17": "moins de 18 ans",
    "18-29": "18 à 29 ans",
    "30-44": "30 à 44 ans",
    "45-64": "45 à 64 ans",
    "65+": "65 ans et plus",
}
# Generic French name of each feature (report, T-63): no value, no clinical content.
FEATURE_LABELS: Final[dict[str, str]] = {
    "lead_days": "Délai de prise de rendez-vous (jours)",
    "hour": "Heure du rendez-vous",
    "weekday": "Jour de la semaine",
    "appointment_type": "Type de rendez-vous",
    "first_visit": "Première visite au cabinet",
    "past_appointments": "Nombre de rendez-vous passés",
    "past_no_show_rate": "Taux d’absence passé lissé",
    "days_since_last_visit": "Jours depuis la dernière visite",
    "age_band": "Tranche d’âge",
    "reminder_consent": "Consentement aux rappels",
}
# The past no-show rate is smoothed toward the clinic rate as if the patient had this many
# extra appointments at that rate: a single absence does not make a patient « always absent ».
PRIOR_WEIGHT: Final = 3.0
# Days since the last visit, when there is none or it is older (a cap, not a real gap).
NO_VISIT_DAYS: Final = 365.0

FINISHED: Final = (S.DONE, S.NO_SHOW)
UPCOMING: Final = (S.SCHEDULED, S.CONFIRMED)

# --- Training ------------------------------------------------------------------------------

TEST_DAYS: Final = 28
VALIDATION_DAYS: Final = 28
MIN_ROWS_PER_SPLIT: Final = 50
MIN_ABSENCES_PER_SPLIT: Final = 5
CALIBRATION_FOLDS: Final = 3
RANDOM_STATE: Final = 0
# L2 penalty of the logistic regression (alpha = 1/C): small data, many columns.
ALPHA: Final = 10.0
BASELINE: Final = "baseline"
LOGISTIC: Final = "logistic_regression"
BOOSTING: Final = "hist_gradient_boosting"
MODEL_KINDS: Final = (LOGISTIC, BOOSTING)
MODEL_LABELS: Final = {
    BASELINE: "Référence (taux d’absence passé lissé)",
    LOGISTIC: "Régression logistique",
    BOOSTING: "HistGradientBoosting",
}

# --- Artifact ------------------------------------------------------------------------------

SUBDIR: Final = "noshow"
METADATA_FILE: Final = "metadata.json"
MODEL_FILE_RE: Final = re.compile(r"^model-[0-9]{8}-[0-9]{6}\.joblib$")
FORMAT_VERSION: Final = 1
RESOURCE_TYPE: Final = "predictions.noshow_model"  # audit resource type of a training run
# T-63: the last training run's report, beside (never inside) the model folder, so a rejected
# run leaves the published model's folder untouched; `make train-noshow` copies it to
# docs/reports.
REPORT_SUBDIR: Final = "reports"
REPORT_FILE: Final = "prevision-absences.md"
TOP_IMPORTANCE: Final = 5

# --- Display -------------------------------------------------------------------------------

LOW, MEDIUM, HIGH = "faible", "moyen", "élevé"
LEVELS: Final = (LOW, MEDIUM, HIGH)
# D-68: values of the `risk` filter of the appointments endpoints, and the badge level of each.
RISK_LEVELS: Final[dict[str, str]] = {"high": HIGH, "medium": MEDIUM, "low": LOW}
RISK_CHOICES: Final = (("high", "Élevé"), ("medium", "Moyen"), ("low", "Faible"))
TOP_FACTORS: Final = 3
UNAVAILABLE_MESSAGE: Final = "Prévision indisponible : aucun modèle entraîné."
NO_MODEL_LABEL: Final = "Aucun modèle entraîné"
MAX_PERIOD_DAYS: Final = scheduling.CALENDAR_MAX_DAYS  # D-48
MAX_ROWS: Final = scheduling.CALENDAR_MAX_ROWS  # D-48
RANGE_TOO_LARGE: Final = "La période demandée dépasse 42 jours."
RANGE_REVERSED: Final = "Le dernier jour doit suivre le premier."
TOO_MANY_ROWS: Final = "Trop de rendez-vous sur cette période : réduisez-la ou filtrez par médecin."


@dataclass(frozen=True)
class AppointmentRow:
    """What the forecast reads of one appointment: scheduling data only (D-65)."""

    id: Any
    doctor_id: Any
    patient_id: Any
    start: datetime
    end: datetime
    created_at: datetime
    status: str
    type_label: str
    birth_date: date
    reminder_consent: bool


ROW_FIELDS: Final = {
    "id": "id",
    "doctor_id": "doctor_id",
    "patient_id": "patient_id",
    "start": "start",
    "end": "end",
    "created_at": "created_at",
    "status": "status",
    "type_label": "type__label",
    "birth_date": "patient__birth_date",
    "reminder_consent": "patient__reminder_consent",
}


def load_rows(queryset: QuerySet[Appointment], limit: int | None = None) -> list[AppointmentRow]:
    """The rows of `queryset` (at most `limit`), ordered by start: one query on the appointment,
    its type and the patient's birth date and reminder consent — no other table."""
    values = queryset.order_by("start", "id").values(*ROW_FIELDS.values())
    if limit is not None:
        values = values[:limit]
    return [
        AppointmentRow(**{name: row[path] for name, path in ROW_FIELDS.items()}) for row in values
    ]


@dataclass(frozen=True)
class History:
    """A patient's finished appointments (Terminé / Absent), by start."""

    starts: list[datetime]
    absent: list[bool]


def histories(rows: Iterable[AppointmentRow]) -> dict[Any, History]:
    grouped: dict[Any, list[tuple[datetime, bool]]] = defaultdict(list)
    for row in rows:
        if row.status in FINISHED:
            grouped[row.patient_id].append((row.start, row.status == S.NO_SHOW))
    result = {}
    for patient_id, visits in grouped.items():
        visits.sort()
        result[patient_id] = History([s for s, _ in visits], [a for _, a in visits])
    return result


def load_histories(patient_ids: Iterable[Any]) -> dict[Any, History]:
    """Finished appointments of these patients (one query, appointment table only)."""
    finished = (
        Appointment.objects.filter(patient_id__in=set(patient_ids), status__in=FINISHED)
        .order_by("start", "id")
        .values_list("patient_id", "start", "status")
    )
    grouped: dict[Any, History] = {}
    for patient_id, start, status in finished:
        history = grouped.setdefault(patient_id, History([], []))
        history.starts.append(start)
        history.absent.append(status == S.NO_SHOW)
    return grouped


def age_band(birth_date: date, day: date) -> str:
    age = day.year - birth_date.year - ((day.month, day.day) < (birth_date.month, birth_date.day))
    for first, last, key in AGE_BANDS:
        if first <= age <= last:
            return key
    return OLDEST_BAND


def features(
    row: AppointmentRow, history: History | None, reference: datetime, clinic_rate: float
) -> dict[str, Any]:
    """The `FEATURES` of one appointment at `reference`, plus `_past_absences` (display only,
    never a model input). History: finished appointments that started before `reference`
    (training: the appointment's start; scoring: now). The gap since the last visit is always
    measured to the appointment's start, so training and scoring see the same quantity."""
    count = bisect_left(history.starts, min(reference, row.start)) if history else 0
    absent = history.absent[:count] if history else []
    starts = history.starts[:count] if history else []
    absences = sum(absent)
    visits = [start for start, missed in zip(starts, absent, strict=True) if not missed]
    since = (row.start - visits[-1]).total_seconds() / 86400 if visits else NO_VISIT_DAYS
    local = timezone.localtime(row.start)
    return {
        "lead_days": max((row.start - row.created_at).total_seconds() / 86400, 0.0),
        "hour": local.hour + local.minute / 60,
        "weekday": local.weekday(),
        "appointment_type": row.type_label,
        "first_visit": not visits,
        "past_appointments": count,
        "past_no_show_rate": (absences + PRIOR_WEIGHT * clinic_rate) / (count + PRIOR_WEIGHT),
        "days_since_last_visit": min(since, NO_VISIT_DAYS),
        "age_band": age_band(row.birth_date, local.date()),
        "reminder_consent": row.reminder_consent,
        "_past_absences": absences,
    }


@dataclass(frozen=True)
class Encoding:
    """Explicit encoding: numbers as they are, booleans as 0/1, one column per category."""

    types: tuple[str, ...]
    columns: tuple[tuple[str, Any], ...] = field(init=False)

    def __post_init__(self) -> None:
        columns: list[tuple[str, Any]] = []
        for name in FEATURES:
            if name == "weekday":
                columns.extend((name, day) for day in range(7))
            elif name == "appointment_type":
                columns.extend((name, label) for label in self.types)
            elif name == "age_band":
                columns.extend((name, key) for *_, key in AGE_BANDS)
                columns.append((name, OLDEST_BAND))
            else:
                columns.append((name, None))
        object.__setattr__(self, "columns", tuple(columns))

    def encode(self, rows: Sequence[dict[str, Any]]) -> Any:
        matrix = np.zeros((len(rows), len(self.columns)), dtype=float)
        for i, row in enumerate(rows):
            for j, (name, category) in enumerate(self.columns):
                value = row[name]
                matrix[i, j] = float(value == category) if name in CATEGORICAL else float(value)
        return matrix


# --- Training ------------------------------------------------------------------------------


class TrainingError(Exception):
    """Not enough data to train (or a split without both labels): nothing is published."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class Split:
    rows: list[AppointmentRow]
    features: list[dict[str, Any]]
    labels: Any  # numpy int array

    @property
    def absences(self) -> int:
        return int(self.labels.sum())


@dataclass
class TrainingResult:
    published: bool
    metadata: dict[str, Any]
    bundle: dict[str, Any] = field(repr=False)


def _local_midnight(day: date) -> datetime:
    return scheduling.day_bounds(day)[0]


def split_rows(rows: Sequence[AppointmentRow], now: datetime) -> dict[str, list[AppointmentRow]]:
    """Finished appointments that started before `now`, by start: test = the last TEST_DAYS
    local days (up to the latest one), validation = the VALIDATION_DAYS before, train = the
    rest. Every train/validation row precedes every test row."""
    labeled = sorted(
        (r for r in rows if r.status in FINISHED and r.start < now),
        key=lambda r: (r.start, str(r.id)),
    )
    if not labeled:
        return {"train": [], "validation": [], "test": []}
    last_day = timezone.localtime(labeled[-1].start).date()
    test_from = _local_midnight(last_day - timedelta(days=TEST_DAYS - 1))
    validation_from = _local_midnight(last_day - timedelta(days=TEST_DAYS + VALIDATION_DAYS - 1))
    return {
        "train": [r for r in labeled if r.start < validation_from],
        "validation": [r for r in labeled if validation_from <= r.start < test_from],
        "test": [r for r in labeled if r.start >= test_from],
    }


def _build_split(
    rows: list[AppointmentRow], history: dict[Any, History], clinic_rate: float
) -> Split:
    feats = [features(r, history.get(r.patient_id), r.start, clinic_rate) for r in rows]
    labels = np.array([int(r.status == S.NO_SHOW) for r in rows], dtype=int)
    return Split(rows, feats, labels)


def _check_split(name: str, split: Split) -> None:
    if len(split.rows) < MIN_ROWS_PER_SPLIT:
        raise TrainingError(
            "not_enough_appointments",
            f"Pas assez de rendez-vous terminés ou absents ({name} : {len(split.rows)}, "
            f"minimum {MIN_ROWS_PER_SPLIT}).",
        )
    absences = split.absences
    if absences < MIN_ABSENCES_PER_SPLIT or absences == len(split.rows):
        raise TrainingError(
            "not_enough_absences",
            f"Pas assez d’absences et de présences pour évaluer un modèle ({name} : {absences} "
            f"absence(s) sur {len(split.rows)}, minimum {MIN_ABSENCES_PER_SPLIT}).",
        )


def _candidates() -> dict[str, Any]:
    return {
        LOGISTIC: make_pipeline(StandardScaler(), LogisticRegression(alpha=ALPHA, max_iter=2000)),
        BOOSTING: HistGradientBoostingClassifier(
            learning_rate=0.05,
            max_iter=150,
            max_depth=3,
            min_samples_leaf=20,
            l2_regularization=1.0,
            early_stopping=False,
            random_state=RANDOM_STATE,
        ),
    }


def _metrics(labels: Any, scores: Any) -> dict[str, float]:
    return {
        "auc": round(float(roc_auc_score(labels, scores)), 4),
        "brier": round(float(brier_score_loss(labels, np.clip(scores, 0, 1))), 4),
    }


def _baseline(split: Split) -> Any:
    return np.array([f["past_no_show_rate"] for f in split.features], dtype=float)


def _reference_values(rows: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Per feature, the training value an appointment is compared with to explain a forecast
    (HistGradientBoosting): the median of a number, the most frequent category or boolean."""
    values: dict[str, Any] = {}
    for name in FEATURES:
        column = [row[name] for row in rows]
        if name in CATEGORICAL or isinstance(column[0], bool):
            values[name] = Counter(column).most_common(1)[0][0]
        else:
            values[name] = float(median(column))
    return values


def _week_start(moment: datetime) -> date:
    day = timezone.localtime(moment).date()
    return day - timedelta(days=day.weekday())


def _weeks(rows: Sequence[AppointmentRow], labels: Any, probabilities: Any) -> list[dict[str, Any]]:
    weeks: dict[date, dict[str, Any]] = {}
    for row, label, probability in zip(rows, labels, probabilities, strict=True):
        week = weeks.setdefault(
            _week_start(row.start), {"appointments": 0, "predicted": 0.0, "actual": 0}
        )
        week["appointments"] += 1
        week["predicted"] += float(probability)
        week["actual"] += int(label)
    return [
        {
            "week_start": day.isoformat(),
            "appointments": week["appointments"],
            "predicted": round(week["predicted"], 2),
            "actual": week["actual"],
        }
        for day, week in sorted(weeks.items())
    ]


def _calibration(labels: Any, probabilities: Any, groups: int = 10) -> list[dict[str, Any]]:
    """Predicted vs observed absence rate by decile of predicted probability (test window)."""
    order = np.argsort(probabilities, kind="stable")
    table = []
    for index, chunk in enumerate(np.array_split(order, groups), start=1):
        if len(chunk) == 0:
            continue
        table.append(
            {
                "decile": index,
                "appointments": len(chunk),
                "predicted": round(float(probabilities[chunk].mean()), 4),
                "observed": round(float(labels[chunk].mean()), 4),
            }
        )
    return table


def _importance(
    loaded: "LoadedModel", rows: list[dict[str, Any]], x: Any, probabilities: Any
) -> list[dict[str, Any]]:
    """The features that move the forecast most on the test window (report, T-63): mean
    absolute contribution per feature (same explanation as the per-appointment factors),
    as a share of the total, top TOP_IMPORTANCE. Feature names only, no value."""
    weights = np.abs(_contributions(loaded, rows, x, probabilities)).mean(axis=0)
    total = float(weights.sum()) or 1.0
    ranked = sorted(zip(FEATURES, weights, strict=True), key=lambda item: -float(item[1]))
    return [
        {"feature": name, "share": round(float(weight) / total, 4)}
        for name, weight in ranked[:TOP_IMPORTANCE]
        if weight > 0
    ]


def train(rows: Sequence[AppointmentRow], now: datetime) -> TrainingResult:
    """Train, compare and (if it beats the baseline) prepare a model. Pure: no database, no
    file; `rows` are every appointment the history may use (finished ones are labelled)."""
    parts = split_rows(rows, now)
    history = histories(rows)
    if len(parts["train"]) < MIN_ROWS_PER_SPLIT:
        raise TrainingError(
            "not_enough_appointments",
            f"Pas assez de rendez-vous terminés ou absents (entraînement : "
            f"{len(parts['train'])}, minimum {MIN_ROWS_PER_SPLIT}).",
        )
    train_labels = [r.status == S.NO_SHOW for r in parts["train"]]
    clinic_rate = sum(train_labels) / len(train_labels)
    splits = {name: _build_split(part, history, clinic_rate) for name, part in parts.items()}
    for name, label in (("train", "entraînement"), ("validation", "validation"), ("test", "test")):
        _check_split(label, splits[name])
    types = tuple(sorted({f["appointment_type"] for f in splits["train"].features}))
    encoding = Encoding(types)
    x = {name: encoding.encode(split.features) for name, split in splits.items()}
    y = {name: split.labels for name, split in splits.items()}

    validation: dict[str, dict[str, float]] = {
        BASELINE: _metrics(y["validation"], _baseline(splits["validation"]))
    }
    fitted = {}
    for kind, estimator in _candidates().items():
        fitted[kind] = clone(estimator).fit(x["train"], y["train"])
        validation[kind] = _metrics(
            y["validation"], fitted[kind].predict_proba(x["validation"])[:, 1]
        )
    # Best validation AUC; on a tie the simpler, explainable logistic regression.
    kind = max((LOGISTIC, BOOSTING), key=lambda k: (validation[k]["auc"], k == LOGISTIC))

    x_fit = np.vstack([x["train"], x["validation"]])
    y_fit = np.concatenate([y["train"], y["validation"]])
    model = CalibratedClassifierCV(
        clone(_candidates()[kind]),
        method="sigmoid",
        cv=TimeSeriesSplit(n_splits=CALIBRATION_FOLDS),
    ).fit(x_fit, y_fit)
    explainer = clone(_candidates()[LOGISTIC]).fit(x_fit, y_fit) if kind == LOGISTIC else None
    probabilities = model.predict_proba(x["test"])[:, 1]
    final = _metrics(y["test"], probabilities)
    baseline_test = _metrics(y["test"], _baseline(splits["test"]))
    reference = _reference_values(splits["train"].features + splits["validation"].features)
    importance = _importance(
        LoadedModel({"reference_values": reference}, model, explainer, encoding),
        splits["test"].features,
        x["test"],
        probabilities,
    )

    trained_at = now.astimezone(UTC)
    by_doctor: dict[str, list[int]] = defaultdict(list)
    for index, row in enumerate(splits["test"].rows):
        by_doctor[str(row.doctor_id)].append(index)
    test_weeks = {"all": _weeks(splits["test"].rows, y["test"], probabilities)}
    for doctor_id, indexes in sorted(by_doctor.items()):
        test_weeks[doctor_id] = _weeks(
            [splits["test"].rows[i] for i in indexes], y["test"][indexes], probabilities[indexes]
        )
    all_rows = splits["train"].rows + splits["validation"].rows + splits["test"].rows
    metadata: dict[str, Any] = {
        "format": FORMAT_VERSION,
        "version": f"{trained_at:%Y%m%d-%H%M%S}",
        "trained_at": trained_at.isoformat(),
        "model_kind": kind,
        "model_label": MODEL_LABELS[kind],
        "features": list(FEATURES),
        "excluded": {
            "sex": "non-discrimination (D-65)",
            "coverage_organism": "non-discrimination (D-65)",
            "clinical_data": "minimisation, données cliniques (D-11)",
        },
        "data_window": {
            "first": timezone.localtime(all_rows[0].start).date().isoformat(),
            "last": timezone.localtime(all_rows[-1].start).date().isoformat(),
            "validation_from": timezone.localtime(splits["validation"].rows[0].start)
            .date()
            .isoformat(),
            "test_from": timezone.localtime(splits["test"].rows[0].start).date().isoformat(),
        },
        "n": {name: len(split.rows) for name, split in splits.items()},
        "absences": {name: split.absences for name, split in splits.items()},
        "clinic_rate": round(clinic_rate, 6),
        "auc": final["auc"],
        "brier": final["brier"],
        "baseline_auc": baseline_test["auc"],
        "baseline_brier": baseline_test["brier"],
        "validation": validation,
        "thresholds": {
            "medium": settings.NOSHOW_THRESHOLD_MEDIUM,
            "high": settings.NOSHOW_THRESHOLD_HIGH,
        },
        "encoding": {"types": list(types)},
        "reference_values": reference,
        "test_weeks": test_weeks,
        "calibration": _calibration(y["test"], probabilities),
        "importance": importance,
    }
    return TrainingResult(
        published=final["auc"] > baseline_test["auc"],
        metadata=metadata,
        bundle={"format": FORMAT_VERSION, "model": model, "explainer": explainer},
    )


def training_rows() -> list[AppointmentRow]:
    return load_rows(Appointment.objects.filter(status__in=FINISHED))


def _audit_details(metadata: dict[str, Any]) -> dict[str, Any]:
    """Counts and metrics only: no appointment, patient or doctor (EF-57)."""
    return {
        "version": metadata["version"],
        "model_kind": metadata["model_kind"],
        "n": metadata["n"],
        "absences": metadata["absences"],
        "auc": metadata["auc"],
        "brier": metadata["brier"],
        "baseline_auc": metadata["baseline_auc"],
        "validation_auc": {kind: m["auc"] for kind, m in metadata["validation"].items()},
    }


def run_training(now: datetime | None = None) -> TrainingResult:
    """`manage.py train_noshow`: train on the database, publish if better than the baseline,
    audit the outcome (system actor). Raises TrainingError when there is not enough data."""
    now = now or timezone.now()
    try:
        result = train(training_rows(), now)
    except TrainingError as error:
        audit.log(
            None,
            AuditAction.PREDICTION_MODEL_TRAINED,
            None,
            AuditResult.FAILURE,
            {"error": error.code},
            resource_type=RESOURCE_TYPE,
        )
        raise
    if result.published:
        publish(result.bundle, result.metadata)
    write_report(report_markdown(result.metadata, result.published))
    audit.log(
        None,
        AuditAction.PREDICTION_MODEL_TRAINED,
        None,
        AuditResult.SUCCESS if result.published else AuditResult.REJECTED,
        _audit_details(result.metadata),
        resource_type=RESOURCE_TYPE,
        resource_id=result.metadata["version"],
    )
    return result


# --- Artifact ------------------------------------------------------------------------------


def model_dir() -> Path:
    return Path(settings.ML_MODELS_DIR) / SUBDIR


def publish(
    bundle: dict[str, Any], metadata: dict[str, Any], directory: Path | None = None
) -> None:
    """Write the model file, then switch `metadata.json` to it (os.replace, atomic). Until the
    switch the previous model stays in use; the previous model file is removed after it."""
    directory = directory or model_dir()
    directory.mkdir(parents=True, exist_ok=True)
    buffer = io.BytesIO()
    joblib.dump(bundle, buffer)
    content = buffer.getvalue()
    model_name = f"model-{metadata['version']}.joblib"
    metadata = {**metadata, "model_file": model_name, "sha256": hashlib.sha256(content).hexdigest()}
    previous = _read_metadata(directory)
    token = uuid.uuid4().hex
    temporary_model = directory / f".{model_name}.{token}.tmp"
    temporary_metadata = directory / f".{METADATA_FILE}.{token}.tmp"
    try:
        temporary_model.write_bytes(content)
        os.replace(temporary_model, directory / model_name)
        temporary_metadata.write_text(
            json.dumps(metadata, ensure_ascii=False, indent=2, sort_keys=True), encoding="utf-8"
        )
        os.replace(temporary_metadata, directory / METADATA_FILE)
    finally:
        for leftover in (temporary_model, temporary_metadata):
            leftover.unlink(missing_ok=True)
    old_name = (previous or {}).get("model_file")
    if isinstance(old_name, str) and old_name != model_name and MODEL_FILE_RE.match(old_name):
        (directory / old_name).unlink(missing_ok=True)
    _CACHE.clear()


def published_metadata() -> dict[str, Any] | None:
    """The published model's `metadata.json`, without loading the model (ENF-26 gauges)."""
    metadata = _read_metadata(model_dir())
    if metadata is None or not {"auc", "baseline_auc", "trained_at"} <= metadata.keys():
        return None
    return metadata


def _read_metadata(directory: Path) -> dict[str, Any] | None:
    try:
        data = json.loads((directory / METADATA_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


@dataclass(frozen=True)
class LoadedModel:
    metadata: dict[str, Any]
    model: Any
    explainer: Any
    encoding: Encoding


_CACHE: dict[str, LoadedModel] = {}


def load_model() -> LoadedModel | None:
    """The published model, or None when there is none or it cannot be trusted: missing or
    unreadable files, a SHA-256 that does not match the metadata (tampered), or content that
    does not load. Never raises (EF-74: « Prévision indisponible », never a 500)."""
    directory = model_dir()
    metadata = _read_metadata(directory)
    if metadata is None:
        return None
    try:
        name = metadata["model_file"]
        if not isinstance(name, str) or not MODEL_FILE_RE.match(name):
            raise ValueError("model_file")
        content = (directory / name).read_bytes()
        digest = hashlib.sha256(content).hexdigest()
        if digest != metadata["sha256"]:
            logger.warning("No-show model ignored: SHA-256 mismatch (tampered or partial file)")
            return None
        cached = _CACHE.get(digest)
        if cached is not None and cached.metadata == metadata:
            return cached
        # The file's SHA-256 matches the metadata written with it by `publish`.
        bundle = joblib.load(io.BytesIO(content))  # nosec B301
        if not isinstance(bundle, dict) or bundle.get("format") != FORMAT_VERSION:
            raise ValueError("bundle")
        loaded = LoadedModel(
            metadata=metadata,
            model=bundle["model"],
            explainer=bundle["explainer"],
            encoding=Encoding(tuple(metadata["encoding"]["types"])),
        )
    except Exception:
        logger.warning("No-show model ignored: unreadable artifact", exc_info=True)
        return None
    _CACHE.clear()
    _CACHE[digest] = loaded
    return loaded


# --- Scoring -------------------------------------------------------------------------------


def level(probability: float) -> str:
    if probability >= settings.NOSHOW_THRESHOLD_HIGH:
        return HIGH
    if probability >= settings.NOSHOW_THRESHOLD_MEDIUM:
        return MEDIUM
    return LOW


def _days(value: float) -> str:
    days = math.floor(value)
    if days < 1:
        return "moins d’un jour"
    return f"{days} jour" + ("s" if days > 1 else "")


def _hour(value: float) -> str:
    hours, minutes = int(value), round((value - int(value)) * 60)
    return f"{hours} h {minutes:02d}" if minutes else f"{hours} h"


LABELS: Final[dict[str, Callable[[dict[str, Any]], str]]] = {
    "lead_days": lambda f: f"Rendez-vous pris {_days(f['lead_days'])} à l’avance",
    "hour": lambda f: f"Heure du rendez-vous : {_hour(f['hour'])}",
    "weekday": lambda f: f"Jour du rendez-vous : {WEEKDAYS[f['weekday']]}",
    "appointment_type": lambda f: f"Type de rendez-vous : {f['appointment_type']}",
    "first_visit": lambda f: (
        "Première visite au cabinet" if f["first_visit"] else "Patient déjà venu au cabinet"
    ),
    "past_appointments": lambda f: f"Rendez-vous passés : {f['past_appointments']}",
    "past_no_show_rate": lambda f: (
        f"Absences passées : {f['_past_absences']} sur {f['past_appointments']} rendez-vous"
    ),
    "days_since_last_visit": lambda f: (
        "Aucune visite récente"
        if f["days_since_last_visit"] >= NO_VISIT_DAYS
        else f"Dernière visite il y a {_days(f['days_since_last_visit'])}"
    ),
    "age_band": lambda f: f"Tranche d’âge : {AGE_BAND_LABELS[f['age_band']]}",
    "reminder_consent": lambda f: (
        "Rappels acceptés" if f["reminder_consent"] else "Pas de consentement aux rappels"
    ),
}


def _contributions(loaded: LoadedModel, rows: list[dict[str, Any]], x: Any, p: Any) -> Any:
    """(appointments x FEATURES) how much each feature raises the risk of each appointment.

    Logistic regression: coefficient times standardized value, summed over a feature's columns.
    HistGradientBoosting: probability minus the probability with the feature set to its
    training reference value."""
    result = np.zeros((len(rows), len(FEATURES)))
    if loaded.explainer is not None:
        scaler, regression = loaded.explainer[0], loaded.explainer[-1]
        columns = scaler.transform(x) * regression.coef_[0]
        for j, (name, _category) in enumerate(loaded.encoding.columns):
            result[:, FEATURES.index(name)] += columns[:, j]
        return result
    reference = loaded.metadata["reference_values"]
    for k, name in enumerate(FEATURES):
        changed = [{**row, name: reference[name]} for row in rows]
        result[:, k] = p - loaded.model.predict_proba(loaded.encoding.encode(changed))[:, 1]
    return result


def _top_factors(row: dict[str, Any], contributions: Any) -> list[dict[str, str]]:
    ranked = sorted(
        ((float(c), name) for name, c in zip(FEATURES, contributions, strict=True) if c > 1e-9),
        reverse=True,
    )
    return [{"feature": name, "label": LABELS[name](row)} for _c, name in ranked[:TOP_FACTORS]]


def _probabilities(
    loaded: LoadedModel, rows: Sequence[AppointmentRow], now: datetime
) -> tuple[list[dict[str, Any]], Any, Any]:
    """Features, encoded matrix and absence probability of each row (at least one), at `now`."""
    history = load_histories(r.patient_id for r in rows)
    clinic_rate = float(loaded.metadata["clinic_rate"])
    feats = [features(r, history.get(r.patient_id), now, clinic_rate) for r in rows]
    x = loaded.encoding.encode(feats)
    return feats, x, loaded.model.predict_proba(x)[:, 1]


def score(
    loaded: LoadedModel, rows: Sequence[AppointmentRow], now: datetime
) -> list[dict[str, Any]]:
    """Probability, level and top factors of each row, at `now`."""
    if not rows:
        return []
    feats, x, probabilities = _probabilities(loaded, rows, now)
    contributions = _contributions(loaded, feats, x, probabilities)
    return [
        {
            "appointment": row.id,
            "start": row.start,
            "probability": round(float(p), 4),
            "level": level(float(p)),
            "factors": _top_factors(feat, contributions[i]),
        }
        for i, (row, feat, p) in enumerate(zip(rows, feats, probabilities, strict=True))
    ]


def _model_summary(metadata: dict[str, Any]) -> dict[str, Any]:
    return {
        "version": metadata["version"],
        "trained_at": metadata["trained_at"],
        "auc": metadata["auc"],
        "baseline_auc": metadata["baseline_auc"],
        "model_kind": metadata["model_kind"],
    }


def unavailable() -> dict[str, Any]:
    return {"available": False, "message": UNAVAILABLE_MESSAGE}


def upcoming(first_day: date, last_day: date, doctor_id: Any = None) -> QuerySet[Appointment]:
    """Planifié / Confirmé appointments between two local days, from today on."""
    start, _ = scheduling.day_bounds(max(first_day, timezone.localdate()))
    _, end = scheduling.day_bounds(last_day)
    queryset = Appointment.objects.filter(start__gte=start, start__lt=end, status__in=UPCOMING)
    if doctor_id is not None:
        queryset = queryset.filter(doctor_id=doctor_id)
    return queryset


def check_range(first_day: date, last_day: date) -> None:
    if last_day < first_day:
        raise BusinessRuleError("invalid_range", RANGE_REVERSED, fields={"end": [RANGE_REVERSED]})
    if (last_day - first_day).days + 1 > MAX_PERIOD_DAYS:
        raise BusinessRuleError(
            "calendar_range_too_large", RANGE_TOO_LARGE, fields={"end": [RANGE_TOO_LARGE]}
        )


def forecast(first_day: date, last_day: date, doctor_id: Any = None) -> dict[str, Any]:
    """`GET /api/predictions/noshow` (EF-74): one forecast per upcoming appointment."""
    check_range(first_day, last_day)
    loaded = load_model()
    if loaded is None:
        return unavailable()
    rows = load_rows(upcoming(first_day, last_day, doctor_id), limit=MAX_ROWS + 1)
    if len(rows) > MAX_ROWS:
        raise BusinessRuleError("calendar_too_many_rows", TOO_MANY_ROWS)
    return {
        "available": True,
        "model": _model_summary(loaded.metadata),
        "results": score(loaded, rows, timezone.now()),
    }


def filter_by_risk(queryset: QuerySet[Appointment], risk: str) -> QuerySet[Appointment]:
    """The appointments of `queryset` whose badge shows the level `risk` (EF-74, D-68): the same
    scope (Planifié / Confirmé, from today on), model and thresholds as `forecast`. An aid for
    reminders: it only reads. Without a model the filter is refused (400) rather than answered
    with an empty list, which would read as « no appointment at risk »."""
    loaded = load_model()
    if loaded is None:
        raise BusinessRuleError("forecast_unavailable", UNAVAILABLE_MESSAGE)
    today, _ = scheduling.day_bounds(timezone.localdate())
    rows = load_rows(queryset.filter(start__gte=today, status__in=UPCOMING), limit=MAX_ROWS + 1)
    if len(rows) > MAX_ROWS:
        raise BusinessRuleError("calendar_too_many_rows", TOO_MANY_ROWS)
    if not rows:
        return queryset.none()
    _, _, probabilities = _probabilities(loaded, rows, timezone.now())
    wanted = RISK_LEVELS[risk]
    return queryset.filter(
        pk__in=[
            row.id for row, p in zip(rows, probabilities, strict=True) if level(float(p)) == wanted
        ]
    )


def summary(period_days: int, doctor_id: Any = None) -> dict[str, Any]:
    """`GET /api/predictions/noshow/summary` (EF-74, Responsable): expected absences per day of
    the coming `period_days` days, and predicted vs actual absences per week on the held-out
    test window (out of sample, from the metadata)."""
    loaded = load_model()
    if loaded is None:
        return unavailable()
    today = timezone.localdate()
    last_day = today + timedelta(days=period_days - 1)
    rows = load_rows(upcoming(today, last_day, doctor_id))
    days: dict[date, dict[str, Any]] = {
        today + timedelta(days=offset): {"appointments": 0, "expected": 0.0}
        for offset in range(period_days)
    }
    for result in score(loaded, rows, timezone.now()):
        day = days[timezone.localtime(result["start"]).date()]
        day["appointments"] += 1
        day["expected"] += result["probability"]
    weeks = loaded.metadata["test_weeks"]
    return {
        "available": True,
        "model": _model_summary(loaded.metadata),
        "days": [
            {
                "date": day,
                "appointments": values["appointments"],
                "expected_absences": round(values["expected"], 2),
            }
            for day, values in sorted(days.items())
        ],
        "test_weeks": weeks.get(str(doctor_id), []) if doctor_id else weeks["all"],
    }


def model_status() -> dict[str, Any]:
    """System health (EF-56): the published model's version and quality, or « no model »."""
    loaded = load_model()
    if loaded is None:
        return {"available": False, "message": NO_MODEL_LABEL}
    return {"available": True, **_model_summary(loaded.metadata)}


# --- Report (T-63) -------------------------------------------------------------------------

REPORT_LIMITS: Final = (
    "Données fictives : le modèle est entraîné sur les données de démonstration (seed). Il "
    "démontre la chaîne de traitement (variables, découpage temporel, comparaison à la "
    "référence, calibration) et doit être réentraîné sur les données réelles du cabinet "
    "avant tout usage ; ses chiffres ne disent rien d’une patientèle réelle.",
    "Usage réel : formalités auprès de la CNDP (loi 09-08) et information des patients sur ce "
    "profilage avant toute mise en service (§8.2).",
    "Aucune décision automatique : la prévision est affichée comme « prévision » avec ses "
    "principaux facteurs ; elle n’annule, ne bloque et ne refuse jamais un rendez-vous (D-65).",
    "Variables exclues : le sexe et la couverture (non-discrimination) et toute donnée "
    "clinique (minimisation, D-11).",
)


def _num(value: Any, digits: int = 2) -> str:
    """« 0,59 »: French decimal comma."""
    return f"{float(value):.{digits}f}".replace(".", ",")


def _day(iso: str) -> str:
    """« 2026-12-07 » → « 07/12/2026 » (JJ/MM/AAAA)."""
    return date.fromisoformat(iso).strftime("%d/%m/%Y")


def _percent(value: Any) -> str:
    return f"{_num(float(value) * 100, 1)} %"


def report_markdown(metadata: dict[str, Any], published: bool) -> str:
    """`prevision-absences.md` (T-63): what the last training run did, for the reader of
    docs/reports. Counts and metrics only: no appointment, patient or doctor."""
    window, n, absences = metadata["data_window"], metadata["n"], metadata["absences"]
    validation = metadata["validation"]
    kind = metadata["model_kind"]
    decision = (
        "**Modèle publié** : son AUC sur la fenêtre de test dépasse celle de la référence."
        if published
        else "**Modèle rejeté** : son AUC sur la fenêtre de test ne dépasse pas celle de la "
        "référence ; rien n’est publié et le modèle précédent, s’il existe, reste en place."
    )
    lines = [
        "# Prévision des absences — rapport d’entraînement",
        "",
        "EF-74, M-21, D-65. Rapport écrit par `python manage.py train_noshow` "
        "(`make train-noshow`).",
        "",
        f"- Version : `{metadata['version']}`",
        f"- Entraîné le : {datetime.fromisoformat(metadata['trained_at']):%d/%m/%Y à %H:%M} (UTC)",
        f"- Modèle retenu : {MODEL_LABELS[kind]}",
        f"- Décision : {decision}",
        "",
        "## Données",
        "",
        f"Rendez-vous Terminé (présent) ou Absent du {_day(window['first'])} au "
        f"{_day(window['last'])} ; Annulé exclu. Découpage temporel : test = les 4 dernières "
        f"semaines (à partir du {_day(window['test_from'])}), validation = les 4 semaines "
        f"précédentes (à partir du {_day(window['validation_from'])}), entraînement = tout ce "
        "qui précède.",
        "",
        "| Partie | Rendez-vous | Absences | Taux d’absence |",
        "| --- | ---: | ---: | ---: |",
    ]
    for key, label in (("train", "Entraînement"), ("validation", "Validation"), ("test", "Test")):
        rate = absences[key] / n[key] if n[key] else 0.0
        lines.append(f"| {label} | {n[key]} | {absences[key]} | {_percent(rate)} |")
    lines += [
        "",
        "## Variables",
        "",
        "Données de planification uniquement (D-65 (2)) :",
        "",
        *[f"- {FEATURE_LABELS[name]} (`{name}`)" for name in metadata["features"]],
        "",
        "Exclues volontairement :",
        "",
        "| Donnée | Raison |",
        "| --- | --- |",
        "| Sexe | Non-discrimination (D-65) |",
        "| Couverture (organisme) | Non-discrimination (D-65) |",
        "| Toute donnée clinique | Minimisation, données cliniques (D-11) |",
        "",
        "## Modèles comparés",
        "",
        "Validation (4 semaines avant le test) : le meilleur AUC est retenu, puis réentraîné "
        "sur entraînement + validation avec des probabilités calibrées (sigmoïde, plis "
        "temporels) et évalué une seule fois sur le test.",
        "",
        "| Modèle | AUC (validation) | Brier (validation) |",
        "| --- | ---: | ---: |",
    ]
    for model_kind in (BASELINE, LOGISTIC, BOOSTING):
        metrics = validation[model_kind]
        lines.append(
            f"| {MODEL_LABELS[model_kind]} | {_num(metrics['auc'], 3)} | "
            f"{_num(metrics['brier'], 4)} |"
        )
    lines += [
        "",
        "## Comparaison à la référence (fenêtre de test, hors échantillon)",
        "",
        "| Modèle | AUC | Brier |",
        "| --- | ---: | ---: |",
        f"| {MODEL_LABELS[kind]} (calibré) | {_num(metadata['auc'], 3)} | "
        f"{_num(metadata['brier'], 4)} |",
        f"| {MODEL_LABELS[BASELINE]} | {_num(metadata['baseline_auc'], 3)} | "
        f"{_num(metadata['baseline_brier'], 4)} |",
        "",
        f"Écart d’AUC : {_num(metadata['auc'] - metadata['baseline_auc'], 3)}. {decision}",
        "",
        "## Calibration (fenêtre de test)",
        "",
        "Rendez-vous classés par probabilité prévue, en déciles : taux d’absence prévu "
        "(moyenne des probabilités) et observé.",
        "",
        "| Décile | Rendez-vous | Prévu | Observé |",
        "| ---: | ---: | ---: | ---: |",
        *[
            f"| {row['decile']} | {row['appointments']} | {_percent(row['predicted'])} | "
            f"{_percent(row['observed'])} |"
            for row in metadata["calibration"]
        ],
        "",
        "## Principaux facteurs",
        "",
        "Part moyenne de chaque variable dans l’explication des prévisions de la fenêtre de "
        "test (régression logistique : coefficient fois valeur standardisée ; "
        "HistGradientBoosting : variation de la probabilité quand la variable prend sa valeur "
        "de référence).",
        "",
    ]
    importance = metadata.get("importance") or []
    if importance:
        lines += ["| Rang | Variable | Part |", "| ---: | --- | ---: |"]
        lines += [
            f"| {rank} | {FEATURE_LABELS[item['feature']]} | {_percent(item['share'])} |"
            for rank, item in enumerate(importance, start=1)
        ]
    else:
        lines.append("Non calculés pour ce modèle.")
    thresholds = metadata["thresholds"]
    lines += [
        "",
        "## Affichage",
        "",
        f"Niveaux : faible sous {_percent(thresholds['medium'])}, moyen à partir de "
        f"{_percent(thresholds['medium'])}, élevé à partir de {_percent(thresholds['high'])}. "
        "Médecin et Secrétaire voient la prévision par rendez-vous (Planifié ou Confirmé, à "
        "partir d’aujourd’hui) avec ses 3 principaux facteurs ; le Responsable voit les "
        "agrégats ; l’Administrateur voit la version et la qualité du modèle.",
        "",
        "## Limites",
        "",
        *[f"- {limit}" for limit in REPORT_LIMITS],
        "",
    ]
    return "\n".join(lines)


def report_path() -> Path:
    return Path(settings.ML_MODELS_DIR) / REPORT_SUBDIR / REPORT_FILE


def write_report(content: str, target: Path | None = None) -> Path:
    """Write the report of every completed run, published or rejected (atomic, LF)."""
    target = target or report_path()
    directory = target.parent
    directory.mkdir(parents=True, exist_ok=True)
    temporary = directory / f".{target.name}.{uuid.uuid4().hex}.tmp"
    try:
        temporary.write_bytes(content.encode("utf-8"))
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    return target
