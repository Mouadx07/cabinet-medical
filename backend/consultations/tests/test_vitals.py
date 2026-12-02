"""Typed vitals (EF-34, EF-35, RG-15): ranges, systolic > diastolic, BMI, highlighting."""

from decimal import Decimal
from typing import Any

import pytest
from django.db import IntegrityError, transaction
from rest_framework.test import APIClient

from consultations.models import VITAL_RANGES, Consultation
from consultations.services import SYSTOLIC_NOT_ABOVE, compute_bmi, range_message
from consultations.tests.factories import ConsultationFactory

pytestmark = pytest.mark.django_db

# One step of each field's precision: the first refused value beyond a bound.
STEPS = {
    "systolic": Decimal(1),
    "diastolic": Decimal(1),
    "heart_rate": Decimal(1),
    "temperature": Decimal("0.1"),
    "weight": Decimal("0.01"),
    "height": Decimal("0.1"),
    "spo2": Decimal(1),
    "glycemia": Decimal("0.01"),
}
INTEGER_FIELDS = {"systolic", "diastolic", "heart_rate", "spo2"}


def _json(field: str, value: Decimal) -> Any:
    return int(value) if field in INTEGER_FIELDS else str(value)


def _patch(client: APIClient, consultation: Consultation, **fields: Any) -> Any:
    consultation.refresh_from_db()
    return client.patch(
        f"/api/consultations/{consultation.pk}",
        {**fields, "version": consultation.version},
        format="json",
    )


def _bounds() -> list[tuple[str, Decimal]]:
    return [(field, bound) for field, bounds in VITAL_RANGES.items() for bound in bounds]


def _outside() -> list[tuple[str, Decimal]]:
    return [
        (field, value)
        for field, (low, high) in VITAL_RANGES.items()
        for value in (low - STEPS[field], high + STEPS[field])
    ]


@pytest.mark.parametrize(("field", "value"), _bounds(), ids=lambda v: str(v))
def test_rg15_vital_accepts_each_range_bound(
    doctor_client: APIClient, draft: Consultation, field: str, value: Decimal
) -> None:
    response = _patch(doctor_client, draft, **{field: _json(field, value)})

    assert response.status_code == 200, response.data
    assert Decimal(str(response.data[field])) == value


@pytest.mark.parametrize(("field", "value"), _outside(), ids=lambda v: str(v))
def test_rg15_vital_rejects_one_step_outside_the_range(
    doctor_client: APIClient, draft: Consultation, field: str, value: Decimal
) -> None:
    response = _patch(doctor_client, draft, **{field: _json(field, value)})

    assert response.status_code == 400
    assert response.data["code"] == "validation_error"
    assert response.data["fields"][field] == [range_message(field)]
    draft.refresh_from_db()
    assert getattr(draft, field) is None


def test_rg15_range_message_is_french_with_units() -> None:
    assert range_message("weight") == "Valeur hors plage acceptée : de 0,5 à 350 kg."
    assert range_message("glycemia") == "Valeur hors plage acceptée : de 0,2 à 6 g/L."


def test_rg15_systolic_must_exceed_diastolic(doctor_client: APIClient, draft: Consultation) -> None:
    equal = _patch(doctor_client, draft, systolic=90, diastolic=90)
    above = _patch(doctor_client, draft, systolic=91, diastolic=90)

    assert equal.status_code == 400
    assert equal.data["fields"]["systolic"] == [SYSTOLIC_NOT_ABOVE]
    assert above.status_code == 200


def test_rg15_patch_systolic_not_above_stored_diastolic_400(
    doctor_client: APIClient, draft: Consultation
) -> None:
    assert _patch(doctor_client, draft, systolic=120, diastolic=80).status_code == 200

    response = _patch(doctor_client, draft, systolic=80)

    assert response.status_code == 400
    assert response.data["fields"]["systolic"] == [SYSTOLIC_NOT_ABOVE]
    draft.refresh_from_db()
    assert (draft.systolic, draft.diastolic) == (120, 80)


def test_rg15_partial_blood_pressure_is_accepted_during_autosave(
    doctor_client: APIClient, draft: Consultation
) -> None:
    response = _patch(doctor_client, draft, systolic=130)

    assert response.status_code == 200
    assert (response.data["systolic"], response.data["diastolic"]) == (130, None)


@pytest.mark.parametrize(
    "values",
    [
        {"systolic": 261},
        {"weight": Decimal("0.4")},
        {"glycemia": Decimal("6.01")},
        {"systolic": 80, "diastolic": 80},
    ],
    ids=["systolic", "weight", "glycemia", "systolic_not_above"],
)
def test_rg15_database_rejects_out_of_range_values(values: dict[str, Any]) -> None:
    with pytest.raises(IntegrityError), transaction.atomic():
        ConsultationFactory.create(**values)


@pytest.mark.parametrize(
    ("values", "expected"),
    [
        (
            {"systolic": 139, "diastolic": 89, "temperature": "37.9", "spo2": 94},
            [],
        ),
        (
            {"systolic": 140, "diastolic": 90, "temperature": "38.0", "spo2": 93},
            ["systolic", "diastolic", "temperature", "spo2"],
        ),
        ({"systolic": 150, "diastolic": 85}, ["systolic"]),
        ({"systolic": 130, "diastolic": 95}, ["diastolic"]),
    ],
    ids=["below", "at_thresholds", "systolic_only", "diastolic_only"],
)
def test_rg15_abnormal_flags_at_thresholds(
    doctor_client: APIClient, draft: Consultation, values: dict[str, Any], expected: list[str]
) -> None:
    response = _patch(doctor_client, draft, **values)

    assert response.status_code == 200, response.data
    assert response.data["abnormal"] == expected


def test_ef34_bmi_computed_by_server_ignores_client_value(
    doctor_client: APIClient, draft: Consultation
) -> None:
    computed = _patch(doctor_client, draft, weight="80.00", height="175.0", bmi="99.99")
    height_removed = _patch(doctor_client, draft, height=None)

    assert computed.status_code == 200
    assert computed.data["bmi"] == "26.12"  # 80 / 1,75²
    assert height_removed.data["bmi"] is None


def test_ef34_bmi_rounding() -> None:
    assert compute_bmi(Decimal("0.5"), Decimal("250")) == Decimal("0.08")
    assert compute_bmi(Decimal("350"), Decimal("30")) == Decimal("3888.89")
    assert compute_bmi(Decimal("70"), None) is None
