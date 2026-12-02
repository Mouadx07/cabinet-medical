"""CA-02 / ENF-06: every registered endpoint x every role, generated from the matrix."""

import pytest
from rest_framework.test import APIClient

from accounts.models import Role
from accounts.tests.factories import UserFactory
from common.errors import MESSAGES
from common.tests.matrix_registry import ENDPOINT_CASES, EndpointCase

pytestmark = pytest.mark.django_db

FORBIDDEN_BODY = {
    "code": "permission_denied",
    "message": MESSAGES["permission_denied"],
    "fields": {},
}


def _owner(case: EndpointCase, caller):
    if not case.scoped:
        return caller
    return caller if case.scope == "self" else UserFactory.create(role=Role.MEDECIN)


def _url(case: EndpointCase, caller) -> str:
    if case.make_object is None:
        return case.path
    return case.path.format(obj=case.make_object(_owner(case, caller)).pk)


def _call(client: APIClient, case: EndpointCase, url: str, caller):
    payload = case.payload
    if case.make_payload is not None:
        payload = case.make_payload(_owner(case, caller))
    return getattr(client, case.method)(url, payload, format=case.format)


@pytest.mark.parametrize("role", Role.values)
@pytest.mark.parametrize("case", ENDPOINT_CASES, ids=lambda case: case.id)
def test_ca02_matrix_generated(case: EndpointCase, role: str):
    user = UserFactory.create(role=role)
    client = APIClient()
    client.force_authenticate(user)

    response = _call(client, case, _url(case, user), user)

    if case.allowed_for(role):
        assert 200 <= response.status_code < 300, response.content
    else:
        assert response.status_code == 403, response.content
        assert response.json() == FORBIDDEN_BODY


@pytest.mark.parametrize("case", ENDPOINT_CASES, ids=lambda case: case.id)
def test_ca02_anonymous_gets_401_on_every_registered_endpoint(case: EndpointCase):
    caller = UserFactory.create(role=Role.MEDECIN)
    url = _url(case, caller)

    response = _call(APIClient(), case, url, caller)

    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"
    assert response.json()["fields"] == {}


def test_ca02_registry_covers_every_permission_kind():
    kinds = {(case.action, case.method, case.scope) for case in ENDPOINT_CASES}
    # yes/no, read (GET ok, POST refused), author and own, on the caller's and another's record.
    assert ("accounts.manage", "post", "self") in kinds
    assert ("audit.view", "post", "self") in kinds
    assert ("clinical_drafts.edit", "patch", "other") in kinds
    assert ("appointments.manage", "patch", "other") in kinds


@pytest.mark.parametrize("case", ENDPOINT_CASES, ids=lambda case: case.id)
def test_d19_forced_password_change_blocks_every_registered_endpoint(case: EndpointCase):
    """Even the Admin, allowed on every account endpoint, is refused until the change."""
    user = UserFactory.create(role=Role.ADMIN, must_change_password=True)
    client = APIClient()
    client.force_authenticate(user)

    response = _call(client, case, _url(case, user), user)

    assert response.status_code == 403, response.content
    assert response.json()["code"] == "password_change_required"
