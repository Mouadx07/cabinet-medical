"""Demo prescriptions for `manage.py seed` (T-37; cahier Annexe B).

Loads the medication catalog (idempotent), then gives about 40 % of the demo finalized
consultations one validated prescription of 1 to 3 common catalog lines, with the current
treatments it adds (EF-21). A line matching one of the patient's allergies (RG-18) is left out,
so no demo prescription carries an override.

Determinism: the choice depends only on the consultation id; prescriptions are numbered in the
order of the consultations (date, id), so the same data gives the same ORD-AAAA-NNNNN numbers.
A validated prescription is never changed (RG-17): the seed only adds the missing ones.
"""

import random
from datetime import timedelta
from typing import Any

from django.utils import timezone

from common.seed import stable_id
from consultations.models import Consultation, ConsultationStatus
from patients.models import PatientStatus
from prescriptions.catalog import load_catalog
from prescriptions.models import Medication, Prescription, PrescriptionLine, PrescriptionStatus
from prescriptions.services import active_allergies, allergy_alerts, next_number
from records.models import CurrentTreatment

SHARE = 0.4
# (DCI, dosage, form) of the catalog, posology, duration in days, quantity (boxes).
LINES: tuple[tuple[str, str, str, str, int, int], ...] = (
    ("Paracétamol", "1 g", "comprimé", "1 comprimé 3 fois par jour si douleur ou fièvre", 5, 2),
    ("Amoxicilline", "1 g", "comprimé", "1 comprimé matin et soir", 7, 2),
    ("Ibuprofène", "400 mg", "comprimé", "1 comprimé 3 fois par jour au cours des repas", 5, 1),
    ("Oméprazole", "20 mg", "gélule", "1 gélule le matin à jeun", 28, 1),
    ("Desloratadine", "5 mg", "comprimé", "1 comprimé le soir", 14, 1),
    ("Amlodipine", "5 mg", "comprimé", "1 comprimé le matin", 30, 1),
    ("Metformine", "850 mg", "comprimé", "1 comprimé matin et soir au cours des repas", 30, 2),
    ("Phloroglucinol", "80 mg", "comprimé", "2 comprimés en cas de douleur, 3 fois par jour", 5, 1),
    ("Ambroxol", "30 mg/5 ml", "sirop", "1 cuillère-mesure 3 fois par jour", 7, 1),
)


def _demo_consultations(reference: Any) -> list[Consultation]:
    from common.seed_agenda import plan

    appointments = {stable_id("appointment", slot.key) for slot in plan(reference)}
    ids = [stable_id("consultation", str(pk)) for pk in appointments]
    return list(
        Consultation.objects.filter(pk__in=ids, status=ConsultationStatus.FINALIZED)
        .select_related("patient", "doctor")
        .order_by("finalized_at", "id")
    )


def seed_prescriptions(reference: Any, report: Any) -> None:
    load_catalog(Medication)
    catalog = {(m.dci, m.strength, m.form): m for m in Medication.objects.all()}
    existing = set(Prescription.objects.values_list("pk", flat=True))
    for consultation in _demo_consultations(reference):
        rng = random.Random(f"prescription:{consultation.pk}")  # noqa: S311 - fake data
        if rng.random() >= SHARE:
            continue
        pk = stable_id("prescription", str(consultation.pk))
        if pk in existing:
            report.count("prescriptions", created=False, changed=False)
            continue
        if consultation.patient.status != PatientStatus.ACTIVE:
            continue
        picked = rng.sample(LINES, k=rng.randint(1, 3))
        allergies = active_allergies(consultation.patient)
        medications = [catalog[(dci, strength, form)] for dci, strength, form, *_ in picked]
        alerted = {a.line for a in allergy_alerts(allergies, [(m, "") for m in medications])}
        kept = [
            (row, med)
            for index, (row, med) in enumerate(zip(picked, medications, strict=True))
            if index not in alerted
        ]
        if not kept:
            continue
        _create(consultation, pk, kept)
        report.count("prescriptions", created=True, changed=True)


def _create(consultation: Consultation, pk: Any, kept: list[tuple[Any, Medication]]) -> None:
    doctor = consultation.doctor
    validated_at = consultation.finalized_at or consultation.date
    year = timezone.localtime(validated_at).year
    prescription = Prescription.objects.create(
        id=pk,
        consultation=consultation,
        doctor=doctor,
        status=PrescriptionStatus.VALIDATED,
        number=next_number(year),
        validated_at=validated_at,
        created_by=doctor,
        updated_by=doctor,
    )
    start = timezone.localdate(validated_at)
    for position, ((_dci, strength, form, posology, days, quantity), medication) in enumerate(
        kept, start=1
    ):
        line = PrescriptionLine.objects.create(
            id=stable_id("prescription-line", f"{pk}:{position}"),
            prescription=prescription,
            position=position,
            medication=medication,
            dosage=strength,
            form=form,
            posology=posology,
            duration_days=days,
            quantity=quantity,
            created_by=doctor,
            updated_by=doctor,
        )
        CurrentTreatment.objects.create(
            id=stable_id("treatment", str(line.pk)),
            patient=consultation.patient,
            medication=line.display_name,
            dosage=posology,
            start_date=start,
            end_date=start + timedelta(days=days - 1),
            prescription_line=line,
            created_by=doctor,
            updated_by=doctor,
        )
