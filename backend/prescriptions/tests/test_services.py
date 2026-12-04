"""T-37 — allergy matching rules (RG-18) and prescription numbering under concurrency (RG-17)."""

import re
import threading
from typing import Any

import pytest
from django.db import connection, transaction

from common.models import YearlyCounter
from prescriptions.models import NUMBER_PATTERN, Medication
from prescriptions.services import allergy_alerts, next_number, normalize
from records.models import Allergy

PARALLEL = 10
YEAR = 2099  # a year no other test numbers in


def test_rg18_normalize_ignores_accents_case_and_plural():
    assert normalize("Pénicillines") == "penicilline"
    assert normalize("  AINS ") == "ain"  # same treatment on both sides of the match
    assert normalize("Acide acétylsalicylique") == "acide acetylsalicylique"


def _allergy(substance: str, dci_or_class: str = "") -> Allergy:
    return Allergy(substance=substance, dci_or_class=dci_or_class)


def _medication(dci: str, therapeutic_class: str) -> Medication:
    return Medication(dci=dci, therapeutic_class=therapeutic_class, form="comprimé", strength="1")


@pytest.mark.parametrize(
    ("allergy", "medication", "label", "matched_on"),
    [
        (
            _allergy("Pénicilline", "Pénicillines"),
            _medication("Amoxicilline", "Pénicillines"),
            "",
            "class",
        ),
        (_allergy("Ibuprofène", "AINS"), _medication("Diclofénac", "AINS"), "", "class"),
        (
            _allergy("Aspirine", "Acide acétylsalicylique"),
            _medication("Acide acétylsalicylique", "AINS"),
            "",
            "dci",
        ),
        (_allergy("Amoxicilline"), None, "AMOXICILLINE 500 mg", "dci"),
    ],
)
def test_rg18_matches_dci_or_class(allergy, medication, label, matched_on):
    alerts = allergy_alerts([allergy], [(medication, label)])

    assert [(alert.line, alert.matched_on) for alert in alerts] == [(0, matched_on)]


@pytest.mark.parametrize(
    ("allergy", "medication", "label"),
    [
        (
            _allergy("Pénicilline", "Pénicillines"),
            _medication("Paracétamol", "Antalgiques non opioïdes"),
            "",
        ),
        (_allergy("Arachide"), None, "Huile d’amande douce"),
        (_allergy("Acide"), None, ""),  # nothing to match against
        (_allergy("Fer"), _medication("Ferrocène", "Autres"), ""),  # whole words only
    ],
)
def test_rg18_no_false_alert(allergy, medication, label):
    assert allergy_alerts([allergy], [(medication, label)]) == []


def _in_thread(work: Any) -> threading.Thread:
    def run() -> None:
        try:
            work()
        finally:
            connection.close()

    return threading.Thread(target=run)


@pytest.mark.django_db
@pytest.mark.committed_data
def test_rg17_concurrent_validations_unique_numbers():
    """Ten validations numbering at the same time get ten distinct, consecutive numbers."""
    barrier = threading.Barrier(PARALLEL)
    numbers: list[str] = []
    errors: list[BaseException] = []
    lock = threading.Lock()

    def number() -> None:
        try:
            barrier.wait(timeout=10)
            with transaction.atomic():
                value = next_number(YEAR)
            with lock:
                numbers.append(value)
        except BaseException as exc:  # reported in the test thread
            errors.append(exc)

    def cleanup() -> None:
        YearlyCounter.objects.filter(key="prescription", year=YEAR).delete()

    threads = [_in_thread(number) for _ in range(PARALLEL)]
    try:
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=30)
    finally:
        closer = _in_thread(cleanup)
        closer.start()
        closer.join()

    assert errors == []
    assert sorted(numbers) == [f"ORD-{YEAR}-{n:05d}" for n in range(1, PARALLEL + 1)]
    assert all(re.match(NUMBER_PATTERN, value) for value in numbers)
