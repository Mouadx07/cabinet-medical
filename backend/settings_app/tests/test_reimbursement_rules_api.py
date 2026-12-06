"""AMO reimbursement rules (EF-64, M-14, D-60), managed by the Responsable.

Permissions for every role are in common/tests/matrix_registry.py (T-53 block).
"""

from decimal import Decimal
from typing import Any

import pytest
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from settings_app import services
from settings_app.models import Act, ReimbursementRule
from settings_app.tests.factories import ActFactory

pytestmark = pytest.mark.django_db

URL = "/api/settings/reimbursement-rules"


@pytest.fixture
def manager() -> User:
    return UserFactory.create(role=Role.RESPONSABLE, first_name="Nadia", last_name="Tazi")


@pytest.fixture
def client(manager: User) -> APIClient:
    api = APIClient()
    api.force_authenticate(manager)
    return api


@pytest.fixture
def act() -> Act:
    return ActFactory.create(code="CS", label="Consultation de médecine générale")


def payload(act: Act, **overrides: Any) -> dict[str, Any]:
    return {
        "act": str(act.pk),
        "organism": "CNSS",
        "base": "80.00",
        "rate": "70.00",
        "ald_rate": "100.00",
        "to_verify": True,
        **overrides,
    }


def make_rule(act: Act, organism: str = "CNSS", **values: Any) -> ReimbursementRule:
    defaults = {"base": "80.00", "rate": "70.00", "ald_rate": "100.00"}
    return ReimbursementRule.objects.create(act=act, organism=organism, **{**defaults, **values})


def test_ef64_responsable_creates_rule(client: APIClient, act: Act, manager: User) -> None:
    response = client.post(URL, payload(act), format="json")

    assert response.status_code == 201, response.content
    body = response.json()
    assert body["act_code"] == "CS"
    assert body["organism"] == "CNSS"
    assert body["organism_label"] == "CNSS"
    assert (body["base"], body["rate"], body["ald_rate"]) == ("80.00", "70.00", "100.00")
    assert body["to_verify"] is True
    assert body["is_active"] is True
    rule = ReimbursementRule.objects.get(pk=body["id"])
    assert rule.created_by == manager


def test_ef64_private_insurance_rule_is_labelled_assurance_privee(
    client: APIClient, act: Act
) -> None:
    response = client.post(URL, payload(act, organism="OTHER"), format="json")

    assert response.status_code == 201, response.content
    assert response.json()["organism_label"] == "Assurance privée"


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("rate", "100.01"),
        ("rate", "-1"),
        ("ald_rate", "120"),
        ("base", "-0.01"),
        ("organism", "NONE"),
        ("organism", "MUTUELLE"),
    ],
)
def test_ef64_rule_validation_rejects_bad_rate_base_organism(
    client: APIClient, act: Act, field: str, value: str
) -> None:
    response = client.post(URL, payload(act, **{field: value}), format="json")

    assert response.status_code == 400
    body = response.json()
    assert body["code"] == "validation_error"
    assert field in body["fields"]
    assert not ReimbursementRule.objects.exists()


def test_ef64_rule_needs_active_act(client: APIClient) -> None:
    inactive = ActFactory.create(is_active=False)

    response = client.post(URL, payload(inactive), format="json")

    assert response.status_code == 400
    assert "act" in response.json()["fields"]


def test_ef64_duplicate_rule_rejected(client: APIClient, act: Act) -> None:
    make_rule(act, "CNSS")
    other = make_rule(act, "CNOPS")

    created = client.post(URL, payload(act), format="json")
    moved = client.patch(
        f"{URL}/{other.pk}", {"organism": "CNSS", "version": other.version}, format="json"
    )

    for response in (created, moved):
        assert response.status_code == 400
        assert response.json()["fields"]["organism"] == [services.DUPLICATE_RULE]
    assert ReimbursementRule.objects.filter(act=act, organism="CNSS").count() == 1


def test_ef64_duplicate_race_is_a_controlled_error(act: Act, manager: User) -> None:
    make_rule(act, "CNSS")

    with pytest.raises(services.BusinessRuleError) as raised:
        services.create_rule(
            manager,
            act=act,
            organism="CNSS",
            base=Decimal("80"),
            rate=Decimal("70"),
            ald_rate=Decimal("100"),
        )

    assert raised.value.get_codes() == "duplicate_rule"


def test_ef64_rule_update_and_deactivation(client: APIClient, act: Act) -> None:
    rule = make_rule(act, to_verify=True)

    response = client.patch(
        f"{URL}/{rule.pk}",
        {"rate": "75.00", "to_verify": False, "is_active": False, "version": rule.version},
        format="json",
    )

    assert response.status_code == 200, response.content
    rule.refresh_from_db()
    assert (rule.rate, rule.to_verify, rule.is_active) == (Decimal("75.00"), False, False)
    assert rule.version == 2


def test_ef64_rule_update_stale_version_409(client: APIClient, act: Act) -> None:
    rule = make_rule(act)
    services.update_rule(None, rule, rule.version, rate=Decimal("60"))  # type: ignore[arg-type]

    response = client.patch(f"{URL}/{rule.pk}", {"rate": "75.00", "version": 1}, format="json")

    assert response.status_code == 409
    assert response.json()["code"] == "stale_version"


def test_ef64_rule_update_requires_version(client: APIClient, act: Act) -> None:
    rule = make_rule(act)

    response = client.patch(f"{URL}/{rule.pk}", {"rate": "75.00"}, format="json")

    assert response.status_code == 400
    assert "version" in response.json()["fields"]


def test_ef64_rule_is_never_deleted(client: APIClient, act: Act) -> None:
    rule = make_rule(act)

    response = client.delete(f"{URL}/{rule.pk}")

    # No DELETE route (RG-27): refused like every unmapped action (deny by default).
    assert response.status_code == 403
    assert ReimbursementRule.objects.filter(pk=rule.pk).exists()


@pytest.mark.parametrize("role", [Role.MEDECIN, Role.SECRETAIRE, Role.ADMIN])
def test_ef64_rules_forbidden_to_other_roles(role: str, act: Act) -> None:
    api = APIClient()
    api.force_authenticate(UserFactory.create(role=role))

    assert api.get(URL).status_code == 403
    assert api.post(URL, payload(act), format="json").status_code == 403
    assert not ReimbursementRule.objects.exists()


def test_ef64_rules_list_filters(client: APIClient, act: Act) -> None:
    ecg = ActFactory.create(code="ECG", label="Électrocardiogramme")
    cs_cnss = make_rule(act, "CNSS", to_verify=True)
    cs_cnops = make_rule(act, "CNOPS", is_active=False)
    ecg_cnss = make_rule(ecg, "CNSS")

    def ids(**params: Any) -> list[str]:
        return [row["id"] for row in client.get(URL, params).json()["results"]]

    assert ids() == [str(cs_cnops.pk), str(cs_cnss.pk), str(ecg_cnss.pk)]
    assert ids(organism="CNSS") == [str(cs_cnss.pk), str(ecg_cnss.pk)]
    assert ids(status="inactive") == [str(cs_cnops.pk)]
    assert ids(to_verify="true") == [str(cs_cnss.pk)]
    assert ids(search="electro") == [str(ecg_cnss.pk)]
    assert ids(act=str(act.pk)) == [str(cs_cnops.pk), str(cs_cnss.pk)]
