"""Demo consultations for `manage.py seed` (T-31, deferred from T-30; Annexe B).

Every demo appointment whose visit took place (« Terminé ») gets one finalized consultation
(RG-14: at most one per appointment) with measured vitals, so the record's chronology (EF-22),
the vital-sign curves (EF-23) and the blood-pressure trend have data.

Determinism: the values depend only on the patient (a stable profile: height, usual weight,
blood pressure and glycemia) and on the appointment (small variations), never on the run.
A finalized consultation is never changed (RG-16): the seed only adds the missing ones, and an
appointment that already has a consultation (the seed's or a doctor's) is left as it is.
"""

import random
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from common.seed import stable_id
from consultations.models import Consultation, ConsultationStatus
from consultations.services import compute_bmi
from patients.models import PatientStatus
from scheduling.models import Appointment, AppointmentStatus

# Fictitious, generic outcomes of a general-practice visit.
DIAGNOSES = (
    "Rhinopharyngite aiguë",
    "Hypertension artérielle, suivi",
    "Lombalgie commune",
    "Gastro-entérite aiguë",
    "Bilan de santé sans particularité",
    "Angine érythémateuse",
    "Diabète de type 2, suivi",
    "Céphalées de tension",
)
PLAN = "Conseils hygiéno-diététiques. Revoir si besoin."
HYPERTENSIVE_SHARE = 0.25  # patients whose usual blood pressure is above 140/90 (RG-15)
DIABETIC_SHARE = 0.12


@dataclass(frozen=True)
class Profile:
    height: Decimal  # cm
    weight: float  # kg
    systolic: int
    diastolic: int
    glycemia: float  # g/L, fasting


def profile(patient_number: int) -> Profile:
    """The usual measures of a demo patient: a function of its number only."""
    rng = random.Random(f"vitals:{patient_number}")  # noqa: S311 - reproducible fake data
    hypertensive = rng.random() < HYPERTENSIVE_SHARE
    diabetic = rng.random() < DIABETIC_SHARE
    height = rng.randint(150, 190)
    return Profile(
        height=Decimal(height),
        weight=round((height / 100) ** 2 * rng.uniform(20, 31), 1),
        systolic=rng.randint(142, 162) if hypertensive else rng.randint(108, 132),
        diastolic=rng.randint(88, 98) if hypertensive else rng.randint(65, 84),
        glycemia=rng.uniform(1.30, 1.80) if diabetic else rng.uniform(0.80, 1.05),
    )


def _decimal(value: float, places: str) -> Decimal:
    return Decimal(str(value)).quantize(Decimal(places), ROUND_HALF_UP)


def consultation_fields(appointment: Appointment, patient_number: int) -> dict[str, Any]:
    """Vitals and texts of the demo consultation of `appointment` (deterministic)."""
    usual = profile(patient_number)
    rng = random.Random(f"consultation:{appointment.pk}")  # noqa: S311 - reproducible fake data
    systolic = usual.systolic + rng.randint(-8, 8)
    diastolic = min(usual.diastolic + rng.randint(-5, 5), systolic - 20)
    weight = _decimal(usual.weight + rng.uniform(-1.5, 1.5), "0.01")
    return {
        "visit_reason": appointment.reason or "Consultation",
        "diagnosis": rng.choice(DIAGNOSES),
        "plan": PLAN,
        "systolic": systolic,
        "diastolic": diastolic,
        "heart_rate": rng.randint(62, 92),
        "temperature": _decimal(rng.uniform(36.3, 37.4), "0.1"),
        "weight": weight,
        "height": usual.height,
        "bmi": compute_bmi(weight, usual.height),
        "spo2": rng.randint(95, 99),
        "glycemia": _decimal(usual.glycemia + rng.uniform(-0.08, 0.08), "0.01"),
    }


def seed_consultations(reference: date, report: Any) -> None:
    """Adds the missing demo consultations of the demo appointments seen by a doctor."""
    from common.seed_agenda import plan

    demo = {stable_id("appointment", slot.key) for slot in plan(reference)}
    done = [
        appointment
        for appointment in Appointment.objects.filter(
            pk__in=demo,
            status=AppointmentStatus.DONE,
            patient__file_number__startswith="P-2025-",
        ).select_related("patient", "doctor")
    ]
    taken = set(
        Consultation.objects.filter(appointment__in=done).values_list("appointment_id", flat=True)
    )
    seeded = set(
        Consultation.objects.filter(
            pk__in=[stable_id("consultation", str(a.pk)) for a in done]
        ).values_list("pk", flat=True)
    )
    missing = []
    for appointment in done:
        pk = stable_id("consultation", str(appointment.pk))
        if appointment.pk in taken or pk in seeded:
            if pk in seeded:
                report.count("consultations", created=False, changed=False)
            continue  # a doctor's consultation, or the demo one moved by a merge (EF-16)
        if appointment.patient.status != PatientStatus.ACTIVE:
            continue  # no new demo consultation on an archived or merged file
        number = int(appointment.patient.file_number.rsplit("-", 1)[1])
        missing.append(
            Consultation(
                id=pk,
                patient=appointment.patient,
                doctor=appointment.doctor,
                appointment=appointment,
                date=appointment.called_at or appointment.start,
                status=ConsultationStatus.FINALIZED,
                finalized_at=appointment.end,
                created_by=appointment.doctor,
                updated_by=appointment.doctor,
                **consultation_fields(appointment, number),
            )
        )
    Consultation.objects.bulk_create(missing, batch_size=1000)
    for _consultation in missing:
        report.count("consultations", created=True, changed=True)
