"""Chronology (EF-22) and vital-sign series (EF-23) of a patient.

Each kind of entry comes from the app that owns the data, named here by a dotted path — like
`patients.relations` names the models of later tasks. A source whose module does not exist yet
(its task has not landed) gives nothing:

- `document`: attachments (T-29, `documents.timeline`);
- `consultation` and `vitals`: consultations and their measured constants (T-30 creates
  `consultations.timeline` with `consultation_entries`, `vitals_entries` and `vitals_points`).
"""

import importlib
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from django.utils import timezone

from patients.models import Patient


@dataclass(frozen=True)
class TimelineEntry:
    kind: str  # one of TIMELINE_SOURCES
    id: str
    date: datetime
    title: str
    detail: str = ""


@dataclass(frozen=True)
class VitalsPoint:
    """Constants measured at one consultation; None when not measured (EF-23)."""

    date: datetime
    weight: Decimal | None = None  # kg
    bmi: Decimal | None = None
    systolic: int | None = None  # mmHg
    diastolic: int | None = None
    glycemia: Decimal | None = None  # g/L


TIMELINE_SOURCES: dict[str, str] = {
    "consultation": "consultations.timeline.consultation_entries",  # T-30
    "document": "documents.timeline.document_entries",
    "vitals": "consultations.timeline.vitals_entries",  # T-30
}
VITALS_SOURCE = "consultations.timeline.vitals_points"  # T-30

TimelineSource = Callable[[Patient], Iterable[TimelineEntry]]
VitalsSource = Callable[[Patient], Iterable[VitalsPoint]]


def load_source(path: str) -> Callable[[Patient], Iterable[Any]] | None:
    """The function at `path`, or None while its module does not exist (later task)."""
    module_path, name = path.rsplit(".", 1)
    try:
        module = importlib.import_module(module_path)
    except ModuleNotFoundError as exc:
        if exc.name == module_path:
            return None
        raise
    source: Callable[[Patient], Iterable[Any]] = getattr(module, name)
    return source


def timeline(patient: Patient, kinds: Iterable[str] | None = None) -> list[TimelineEntry]:
    """Entries of the requested kinds (all by default), newest first (EF-22)."""
    wanted = set(kinds) if kinds else set(TIMELINE_SOURCES)
    found: list[TimelineEntry] = []
    for kind, path in TIMELINE_SOURCES.items():
        source = load_source(path) if kind in wanted else None
        if source is not None:
            found.extend(source(patient))
    return sorted(found, key=lambda entry: (entry.date, entry.id), reverse=True)


def vitals_series(patient: Patient, since: date | None = None) -> dict[str, list[dict[str, Any]]]:
    """Weight, BMI, blood pressure and glycemia over time, oldest first (EF-23)."""
    source = load_source(VITALS_SOURCE)
    points = sorted(source(patient) if source else [], key=lambda point: point.date)
    series: dict[str, list[dict[str, Any]]] = {
        "weight": [],
        "bmi": [],
        "blood_pressure": [],
        "glycemia": [],
    }
    for point in points:
        if since is not None and timezone.localdate(point.date) < since:  # Africa/Casablanca
            continue
        for name in ("weight", "bmi", "glycemia"):
            value = getattr(point, name)
            if value is not None:
                series[name].append({"date": point.date, "value": value})
        if point.systolic is not None and point.diastolic is not None:
            series["blood_pressure"].append(
                {"date": point.date, "systolic": point.systolic, "diastolic": point.diastolic}
            )
    return series
