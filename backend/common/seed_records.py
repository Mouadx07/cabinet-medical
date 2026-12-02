"""Demo medical records (T-29, Annexe B « 200 patients fictifs avec antécédents et allergies »).

Deterministic like the rest of the seed (`common.seed`): `random.Random(SEED)` over the fixed
lists of `common.seed_data`, fixed dates, stable ids. Missing lines are inserted in one
statement; a demo line edited or archived by hand is put back (`update_with_version`, RG-26).
Its patient is never changed back: a merge moves demo lines to the kept file (EF-16), and the
seed adds nothing to a merged file. Lines created by users are never touched (RG-27).
"""

import random
from datetime import date, timedelta
from typing import Any

from common import seed_data as data
from common.locking import update_with_version
from common.seed import PATIENT_COUNT, SEED, SeedReport, _weighted, stable_id
from patients.models import Patient, PatientStatus
from records.models import Allergy, Antecedent, RecordEntry

FIRST_DATE = date(1995, 1, 1)


def _count(rng: random.Random, weights: list[tuple[int, int]]) -> int:
    return _weighted(rng, weights, lambda count, _weight: count)


def record_rows() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """(antecedents, allergies) of the 200 demo patients: same lists at every call."""
    rng = random.Random(SEED + 29)  # noqa: S311 - reproducible fake data, not a secret
    antecedents: list[dict[str, Any]] = []
    allergies: list[dict[str, Any]] = []
    for number in range(1, PATIENT_COUNT + 1):
        patient_id = stable_id("patient", number)
        for index, (kind, label) in enumerate(
            rng.sample(data.ANTECEDENTS, _count(rng, data.ANTECEDENT_COUNTS))
        ):
            dated = kind in ("medical", "surgical")
            antecedents.append(
                {
                    "id": stable_id("antecedent", f"{number}-{index}"),
                    "patient_id": patient_id,
                    "type": kind,
                    "label": label,
                    "date": FIRST_DATE + timedelta(days=rng.randrange(10_000)) if dated else None,
                    "remark": "",
                }
            )
        for index, (substance, dci, kind, reaction, severity) in enumerate(
            rng.sample(data.ALLERGIES, _count(rng, data.ALLERGY_COUNTS))
        ):
            allergies.append(
                {
                    "id": stable_id("allergy", f"{number}-{index}"),
                    "patient_id": patient_id,
                    "substance": substance,
                    "dci_or_class": dci,
                    "type": kind,
                    "reaction": reaction,
                    "severity": severity,
                }
            )
    return antecedents, allergies


def _sync_rows(model: type[RecordEntry], rows: list[dict[str, Any]], report: SeedReport) -> None:
    label = str(model._meta.verbose_name_plural)
    existing = {
        entry.pk: entry for entry in model._base_manager.filter(pk__in=[r["id"] for r in rows])
    }
    merged = set(Patient.objects.filter(status=PatientStatus.MERGED).values_list("pk", flat=True))
    missing: list[RecordEntry] = []
    for row in rows:
        values = {**row, "is_archived": False}
        entry = existing.get(values.pop("id"))
        patient_id = values.pop("patient_id")
        if entry is None:
            if patient_id in merged:
                continue
            entry = model(id=row["id"], patient_id=patient_id, **values)
            entry.clean_fields()
            missing.append(entry)
            continue
        changes = {name: value for name, value in values.items() if getattr(entry, name) != value}
        if changes:
            update_with_version(entry, entry.version, None, **changes)
        report.count(label, created=False, changed=bool(changes))
    model._base_manager.bulk_create(missing)
    for _entry in missing:
        report.count(label, created=True, changed=True)


def seed_records(report: SeedReport) -> None:
    antecedents, allergies = record_rows()
    _sync_rows(Antecedent, antecedents, report)
    _sync_rows(Allergy, allergies, report)
