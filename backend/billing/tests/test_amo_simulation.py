"""AMO reimbursement simulation (EF-64, M-14, D-60).

Part remboursée = taux (ou taux ALD) x min(prix, base) x quantité, arrondi au centime
(demi supérieur), plafonné au total net ; part patient = total net - part remboursée.
"""

from collections.abc import Callable
from decimal import Decimal
from typing import Any

import pytest
from rest_framework.test import APIClient

from accounts.models import User
from billing import amo, services
from billing.models import Invoice
from patients.models import Patient
from settings_app import services as settings_services
from settings_app.models import Act, ReimbursementRule
from settings_app.tests.factories import ActFactory

pytestmark = pytest.mark.django_db

D = Decimal


def rule(act: Act, organism: str = "CNSS", **values: Any) -> ReimbursementRule:
    defaults = {"base": D("80.00"), "rate": D("70.00"), "ald_rate": D("100.00")}
    return ReimbursementRule.objects.create(act=act, organism=organism, **{**defaults, **values})


def cover(patient: Patient, organism: str = "CNSS", *, ald: bool = False) -> Patient:
    patient.coverage_organism = organism
    patient.registration_number = "" if organism == "NONE" else "123456789"
    patient.is_ald = ald
    patient.save()
    return patient


def as_user(user: User) -> APIClient:
    api = APIClient()
    api.force_authenticate(user)
    return api


def test_ef64_simulation_uses_configured_base_and_rate(
    patient: Patient, consultation_act: Act, make_invoice: Callable[..., Invoice]
) -> None:
    cover(patient, "CNSS")
    rule(consultation_act, "CNSS", base=D("80.00"), rate=D("70.00"))
    invoice = make_invoice()  # 1 x 200.00

    result = amo.simulate(invoice)

    line = result["lines"][0]
    assert (line["base"], line["rate"], line["reimbursed"]) == (D("80.00"), D("70.00"), D("56.00"))
    assert line["rule_missing"] is False
    assert (result["net_total"], result["reimbursed"], result["patient_part"]) == (
        D("200.00"),
        D("56.00"),
        D("144.00"),
    )
    assert (result["organism"], result["organism_label"]) == ("CNSS", "CNSS")
    assert result["registration_number"] == "123456789"


def test_ef64_act_priced_below_base_is_reimbursed_on_its_price(
    patient: Patient, make_invoice: Callable[..., Invoice]
) -> None:
    cover(patient, "CNOPS")
    cheap = ActFactory.create(price=D("50.00"))
    rule(cheap, "CNOPS", base=D("80.00"), rate=D("80.00"))

    result = amo.simulate(make_invoice(lines=[(cheap, 1)]))

    assert result["reimbursed"] == D("40.00")
    assert result["patient_part"] == D("10.00")


def test_ef64_quantity_multiplies(
    patient: Patient, consultation_act: Act, ecg: Act, make_invoice: Callable[..., Invoice]
) -> None:
    cover(patient, "CNSS")
    rule(consultation_act, base=D("80.00"), rate=D("70.00"))
    rule(ecg, base=D("100.00"), rate=D("70.00"))
    invoice = make_invoice(lines=[(consultation_act, 1), (ecg, 2)])  # 200 + 2 x 150 = 500

    result = amo.simulate(invoice)

    assert [line["reimbursed"] for line in result["lines"]] == [D("56.00"), D("140.00")]
    assert (result["reimbursed"], result["patient_part"]) == (D("196.00"), D("304.00"))


def test_ef64_rounding_is_half_up(patient: Patient, make_invoice: Callable[..., Invoice]) -> None:
    cover(patient, "CNSS")
    first = ActFactory.create(price=D("100.00"))
    second = ActFactory.create(price=D("100.00"))
    rule(first, base=D("33.33"), rate=D("70.00"))  # 23.331 → 23.33
    rule(second, base=D("10.25"), rate=D("50.00"))  # 5.125 → 5.13

    result = amo.simulate(make_invoice(lines=[(first, 1), (second, 1)]))

    assert [line["reimbursed"] for line in result["lines"]] == [D("23.33"), D("5.13")]
    assert result["reimbursed"] == D("28.46")


def test_ef63_ef64_ald_patient_uses_ald_rate(
    patient: Patient, consultation_act: Act, make_invoice: Callable[..., Invoice]
) -> None:
    cover(patient, "CNSS", ald=True)
    rule(consultation_act, base=D("80.00"), rate=D("70.00"), ald_rate=D("90.00"))

    result = amo.simulate(make_invoice())

    assert result["is_ald"] is True
    assert result["lines"][0]["rate"] == D("90.00")
    assert (result["reimbursed"], result["patient_part"]) == (D("72.00"), D("128.00"))


def test_ef64_changing_rule_changes_simulation(
    patient: Patient,
    consultation_act: Act,
    make_invoice: Callable[..., Invoice],
    manager: User,
    secretary: User,
) -> None:
    cover(patient, "CNSS")
    current = rule(consultation_act, base=D("80.00"), rate=D("70.00"))
    invoice = make_invoice(issued=True)
    path = f"/api/invoices/{invoice.pk}/amo-simulation"
    before = as_user(secretary).get(path).json()

    settings_services.update_rule(
        manager, current, current.version, base=D("150.00"), rate=D("80.00")
    )
    after = as_user(secretary).get(path).json()

    assert (before["reimbursed"], before["patient_part"]) == ("56.00", "144.00")
    assert (after["reimbursed"], after["patient_part"]) == ("120.00", "80.00")
    invoice.refresh_from_db()
    assert invoice.total == D("200.00")  # nothing written on the invoice (RG-21)


def test_ef64_rule_of_another_organism_is_not_used(
    patient: Patient, consultation_act: Act, make_invoice: Callable[..., Invoice]
) -> None:
    cover(patient, "AMO_TADAMON")
    rule(consultation_act, "CNSS")

    result = amo.simulate(make_invoice())

    assert result["lines"][0]["rule_missing"] is True
    assert result["reimbursed"] == D("0.00")
    assert result["organism_label"] == "AMO Tadamon"


def test_ef64_uncovered_patient_pays_all(
    patient: Patient, consultation_act: Act, make_invoice: Callable[..., Invoice]
) -> None:
    cover(patient, "NONE")
    rule(consultation_act, "CNSS")

    result = amo.simulate(make_invoice())

    assert result["organism_label"] == "Aucune couverture"
    assert result["lines"][0]["rule_missing"] is True
    assert (result["reimbursed"], result["patient_part"]) == (D("0.00"), D("200.00"))


def test_ef64_ald_patient_without_coverage_reimburses_nothing(
    patient: Patient, consultation_act: Act, make_invoice: Callable[..., Invoice]
) -> None:
    cover(patient, "NONE", ald=True)
    rule(consultation_act, "CNSS")

    result = amo.simulate(make_invoice())

    assert result["is_ald"] is True
    assert (result["reimbursed"], result["patient_part"]) == (D("0.00"), D("200.00"))


def test_ef64_missing_or_inactive_rule_reimburses_nothing(
    patient: Patient, consultation_act: Act, ecg: Act, make_invoice: Callable[..., Invoice]
) -> None:
    cover(patient, "CNSS")
    rule(consultation_act, is_active=False)  # ecg: no rule at all

    result = amo.simulate(make_invoice(lines=[(consultation_act, 1), (ecg, 1)]))

    assert [line["rule_missing"] for line in result["lines"]] == [True, True]
    assert [line["base"] for line in result["lines"]] == [None, None]
    assert (result["reimbursed"], result["patient_part"]) == (D("0.00"), D("350.00"))


def test_ef64_reimbursed_capped_at_net_total(
    patient: Patient,
    consultation_act: Act,
    make_invoice: Callable[..., Invoice],
    doctor: User,
) -> None:
    cover(patient, "CNSS")
    rule(consultation_act, base=D("200.00"), rate=D("100.00"))
    discounted = make_invoice(discount_value="150")  # total 50.00
    credited = make_invoice(issued=True)
    services.issue_credit_note(doctor, credited, amount=D("170.00"), reason="Erreur d’acte")
    credited.refresh_from_db()

    by_discount = amo.simulate(discounted)
    by_credit = amo.simulate(credited)

    assert (by_discount["net_total"], by_discount["reimbursed"]) == (D("50.00"), D("50.00"))
    assert by_discount["patient_part"] == D("0.00")
    assert (by_credit["net_total"], by_credit["reimbursed"]) == (D("30.00"), D("30.00"))
    assert by_credit["patient_part"] == D("0.00")


def test_ef64_to_verify_propagates(
    patient: Patient, consultation_act: Act, ecg: Act, make_invoice: Callable[..., Invoice]
) -> None:
    cover(patient, "CNSS")
    rule(consultation_act, to_verify=True)
    rule(ecg, to_verify=False)
    invoice = make_invoice(lines=[(consultation_act, 1), (ecg, 1)])

    result = amo.simulate(invoice)
    ReimbursementRule.objects.update(to_verify=False)
    checked = amo.simulate(invoice)

    assert [line["to_verify"] for line in result["lines"]] == [True, False]
    assert result["to_verify"] is True
    assert checked["to_verify"] is False


def test_ef63_ef64_simulation_api_response(
    patient: Patient,
    consultation_act: Act,
    make_invoice: Callable[..., Invoice],
    doctor: User,
) -> None:
    cover(patient, "CNSS", ald=True)
    rule(consultation_act, to_verify=True)
    invoice = make_invoice()

    response = as_user(doctor).get(f"/api/invoices/{invoice.pk}/amo-simulation")

    assert response.status_code == 200, response.content
    assert response.json() == {
        "organism": "CNSS",
        "organism_label": "CNSS",
        "registration_number": "123456789",
        "is_ald": True,
        "lines": [
            {
                "position": 1,
                "act_code": "C",
                "label": "Consultation",
                "quantity": 1,
                "amount": "200.00",
                "base": "80.00",
                "rate": "100.00",
                "reimbursed": "80.00",
                "rule_missing": False,
                "to_verify": True,
            }
        ],
        "net_total": "200.00",
        "reimbursed": "80.00",
        "patient_part": "120.00",
        "to_verify": True,
    }


@pytest.mark.parametrize(
    ("user_fixture", "expected"),
    [("doctor", 200), ("secretary", 200), ("manager", 403), ("admin", 403)],
)
def test_ef64_simulation_permissions(
    request: pytest.FixtureRequest,
    make_invoice: Callable[..., Invoice],
    user_fixture: str,
    expected: int,
) -> None:
    invoice = make_invoice()
    user = request.getfixturevalue(user_fixture)

    response = as_user(user).get(f"/api/invoices/{invoice.pk}/amo-simulation")

    assert response.status_code == expected
    if expected == 403:  # D-60, D-10: no organism or registration number for these roles
        assert "registration_number" not in response.json()
