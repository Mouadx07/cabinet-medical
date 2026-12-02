"""Consultations in the patient chronology (EF-22) and the vital-sign series (EF-23).

Read by `records.timeline` (doctor only, RG-30). Drafts are included: what was measured is real
even before finalisation.
"""

from collections.abc import Iterator
from decimal import Decimal

from consultations.models import Consultation, ConsultationStatus
from patients.models import Patient
from records.timeline import TimelineEntry, VitalsPoint

DETAIL_MAX = 120


def _consultations(patient: Patient) -> Iterator[Consultation]:
    yield from Consultation.objects.filter(patient=patient).order_by("-date")


def _short(text: str) -> str:
    text = " ".join(text.split())
    return text if len(text) <= DETAIL_MAX else text[: DETAIL_MAX - 1] + "…"


def _number(value: Decimal) -> str:
    return f"{value.normalize():f}".replace(".", ",")


def consultation_entries(patient: Patient) -> Iterator[TimelineEntry]:
    for consultation in _consultations(patient):
        draft = consultation.status == ConsultationStatus.DRAFT
        yield TimelineEntry(
            kind="consultation",
            id=str(consultation.pk),
            date=consultation.date,
            title="Consultation (brouillon)" if draft else "Consultation",
            detail=_short(consultation.diagnosis or consultation.visit_reason),
        )


def vitals_summary(consultation: Consultation) -> str:
    """« TA 135/85 mmHg · FC 72 bpm · T 37,5 °C · … », measured values only."""
    c = consultation
    parts = []
    if c.systolic is not None and c.diastolic is not None:
        parts.append(f"TA {c.systolic}/{c.diastolic} mmHg")
    if c.heart_rate is not None:
        parts.append(f"FC {c.heart_rate} bpm")
    if c.temperature is not None:
        parts.append(f"T {_number(c.temperature)} °C")
    if c.weight is not None:
        parts.append(f"Poids {_number(c.weight)} kg")
    if c.height is not None:
        parts.append(f"Taille {_number(c.height)} cm")
    if c.bmi is not None:
        parts.append(f"IMC {_number(c.bmi)}")
    if c.spo2 is not None:
        parts.append(f"SpO2 {c.spo2} %")
    if c.glycemia is not None:
        parts.append(f"Glycémie {_number(c.glycemia)} g/L")
    return " · ".join(parts)


def vitals_entries(patient: Patient) -> Iterator[TimelineEntry]:
    for consultation in _consultations(patient):
        summary = vitals_summary(consultation)
        if summary:
            yield TimelineEntry(
                kind="vitals",
                id=f"{consultation.pk}-vitals",
                date=consultation.date,
                title="Constantes",
                detail=summary,
            )


def vitals_points(patient: Patient) -> Iterator[VitalsPoint]:
    for consultation in _consultations(patient):
        yield VitalsPoint(
            date=consultation.date,
            weight=consultation.weight,
            bmi=consultation.bmi,
            systolic=consultation.systolic,
            diastolic=consultation.diastolic,
            glycemia=consultation.glycemia,
        )
