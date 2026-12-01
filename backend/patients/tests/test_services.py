"""Patient services without HTTP: counter (RG-07), counts registry (EF-18), merge edge cases."""

from datetime import date
from typing import Any

import pytest
from django.db import IntegrityError, transaction

from accounts.models import Role
from accounts.tests.factories import UserFactory
from common.counters import next_value
from common.errors import BusinessRuleError
from common.models import YearlyCounter
from patients import relations, services
from patients.models import Patient, PatientStatus
from patients.relations import CountedRelation, counts_for
from patients.tests.factories import PatientFactory
from patients.validators import age_on, oldest_birth_date
from tests_support.models import PatientLink

pytestmark = pytest.mark.django_db


def test_rg07_counter_has_no_gaps_and_restarts_each_year() -> None:
    with transaction.atomic():
        values = [next_value("patient", 2026) for _ in range(3)]
        other_year = next_value("patient", 2027)
        other_key = next_value("invoice", 2026)

    assert values == [1, 2, 3]
    assert other_year == 1
    assert other_key == 1


def test_rg07_rolled_back_creation_gives_its_number_back() -> None:
    with pytest.raises(RuntimeError), transaction.atomic():
        next_value("patient", 2026)
        raise RuntimeError("rollback")

    with transaction.atomic():
        assert next_value("patient", 2026) == 1
    assert YearlyCounter.objects.get(key="patient", year=2026).last_value == 1


def test_rg07_counter_refuses_to_run_outside_a_transaction() -> None:
    from django.db import connection

    # pytest-django wraps each test in a transaction; leave it to check the guard.
    connection.in_atomic_block, saved = False, connection.in_atomic_block
    try:
        with pytest.raises(RuntimeError):
            next_value("patient", 2026)
    finally:
        connection.in_atomic_block = saved


def test_rg06_oldest_birth_date_handles_29_february() -> None:
    assert oldest_birth_date(date(2020, 2, 29)) == date(1900, 2, 28)  # 1900: not leap
    assert oldest_birth_date(date(2026, 12, 1)) == date(1906, 12, 1)


def test_ef18_age_counts_full_years() -> None:
    assert age_on(date(1984, 3, 14), date(2026, 3, 13)) == 41
    assert age_on(date(1984, 3, 14), date(2026, 3, 14)) == 42


def test_ef18_counts_use_the_registry_and_the_matrix(monkeypatch: Any) -> None:
    patient = PatientFactory.create()
    PatientLink.objects.create(patient=patient, label="a")
    PatientLink.objects.create(patient=patient, label="b")
    monkeypatch.setattr(
        relations,
        "COUNTED_RELATIONS",
        [
            CountedRelation("links", "tests_support.PatientLink", "agenda.view"),
            CountedRelation("clinical_links", "tests_support.PatientLink", "records.view_clinical"),
            CountedRelation("future", "nowhere.Future", "agenda.view"),
        ],
    )
    doctor = UserFactory.create(role=Role.MEDECIN)
    secretary = UserFactory.create(role=Role.SECRETAIRE)

    assert counts_for(patient, doctor) == {"links": 2, "clinical_links": 2, "future": 0}
    assert counts_for(patient, secretary) == {"links": 2, "future": 0}


def test_ef16_merge_conflict_in_the_database_is_a_controlled_error(monkeypatch: Any) -> None:
    target, source = PatientFactory.create(), PatientFactory.create()
    actor = UserFactory.create(role=Role.SECRETAIRE)

    def conflicting_move(*args: Any) -> dict[str, int]:
        raise IntegrityError("exclusion constraint")

    monkeypatch.setattr(services, "_move_relations", conflicting_move)

    with pytest.raises(BusinessRuleError) as error:
        services.merge_patients(
            actor, target, source, target_version=1, source_version=1, confirm=True
        )

    assert error.value.get_codes() == "merge_conflict"
    source.refresh_from_db()
    assert source.status == PatientStatus.ACTIVE


def test_ef16_many_to_many_links_to_patient_are_refused_loudly() -> None:
    class FakeRel:
        related_model = PatientLink
        many_to_many = True

    class FakeMeta:
        related_objects = [FakeRel()]

    class FakeModel:
        _meta = FakeMeta

    with pytest.raises(NotImplementedError):
        relations.patient_relations(FakeModel)  # type: ignore[arg-type]


def test_rg05_database_rejects_a_duplicate_cin() -> None:
    PatientFactory.create(cin="BE1")

    with pytest.raises(IntegrityError), transaction.atomic():
        PatientFactory.create(cin="BE1")


def test_ef16_database_rejects_inconsistent_merge_state() -> None:
    target = PatientFactory.create()

    with pytest.raises(IntegrityError), transaction.atomic():
        PatientFactory.create(status=PatientStatus.MERGED)
    with pytest.raises(IntegrityError), transaction.atomic():
        PatientFactory.create(merged_into=target)


def test_ef14_search_text_is_kept_by_the_database() -> None:
    patient = PatientFactory.create(last_name="Bénali", first_name="Sarah", phone="0661220845")
    Patient.objects.filter(pk=patient.pk).update(last_name="Él Ouafi")

    patient.refresh_from_db()

    assert "el ouafi sarah" in patient.search_text
    assert "+212661220845" in patient.search_text


def test_rg05_database_rejects_a_merged_file_holding_a_cin() -> None:
    target = PatientFactory.create()

    with pytest.raises(IntegrityError), transaction.atomic():
        PatientFactory.create(status=PatientStatus.MERGED, merged_into=target, cin="AB1")
