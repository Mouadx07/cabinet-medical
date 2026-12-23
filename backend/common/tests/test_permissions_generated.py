"""CA-02 / ENF-06: every registered endpoint x every role, generated from the matrix.

T-46: every route of the API is registered (or exempted with a reason), and every cell of the
§3.2 matrix is exercised by at least one endpoint.
"""

from collections.abc import Iterator

import httpx
import pytest
import respx
from django.conf import settings
from django.urls import get_resolver, resolve
from django.urls.resolvers import URLPattern, URLResolver
from rest_framework.permissions import SAFE_METHODS
from rest_framework.test import APIClient

from accounts.models import ALLOWED_ROLE_SETS, Role
from accounts.tests.factories import UserFactory
from common.errors import MESSAGES
from common.permissions_matrix import MATRIX, Perm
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
    obj = case.make_object(_owner(case, caller))
    url = case.path.format(obj=obj.pk)
    query = getattr(obj, "url_query", None)  # e.g. the token of a signed download link
    if query:
        url += ("&" if "?" in url else "?") + query
    return url


SOAP_ANSWER = {
    "draft": {
        "subjectif": "Toux sèche depuis 3 jours.",
        "objectif": {
            "constantes": {
                "ta_systolique": None,
                "ta_diastolique": None,
                "temperature": 38.2,
                "fc": None,
                "poids": None,
                "spo2": None,
            },
            "examen": None,
        },
        "analyse": "Probable virose.",
        "plan": None,
        "informations_manquantes": [],
        "avertissements": [],
    },
    "meta": {
        "model": "qwen2.5:7b",
        "model_version": "sha256:abc123",
        "prompt_version": "soap_v1",
        "duration_ms": 1200,
        "prompt_tokens": 100,
        "completion_tokens": 50,
        "attempts": 1,
    },
}


TRANSCRIPT_ANSWER = {
    "text": "Toux sèche depuis trois jours.",
    "meta": {
        "model": "faster-whisper-small",
        "device": "cpu",
        "compute_type": "int8",
        "audio_seconds": 4.2,
        "duration_ms": 1500,
    },
}


@pytest.fixture(autouse=True)
def ai_service() -> Iterator[respx.MockRouter]:
    """The ai-service is always mocked in tests: an allowed doctor gets a SOAP draft (ai.use)."""
    with respx.mock(assert_all_called=False) as router:
        router.post(f"{settings.AI_SERVICE_URL}/v1/soap-draft").mock(
            return_value=httpx.Response(200, json=SOAP_ANSWER)
        )
        router.post(f"{settings.AI_SERVICE_URL}/v1/transcribe").mock(
            return_value=httpx.Response(200, json=TRANSCRIPT_ANSWER)
        )
        yield router


def _call(client: APIClient, case: EndpointCase, url: str, caller):
    if case.audio is not None:
        return client.post(url, case.audio, content_type="application/octet-stream")
    payload = case.payload
    if case.make_payload is not None:
        payload = case.make_payload(_owner(case, caller))
    return getattr(client, case.method)(url, payload, format=case.format)


@pytest.mark.parametrize("roles", ALLOWED_ROLE_SETS, ids="+".join)
@pytest.mark.parametrize("case", ENDPOINT_CASES, ids=lambda case: case.id)
def test_ca02_matrix_generated(case: EndpointCase, roles: tuple[Role, ...]):
    """Every endpoint x every role, alone or combined (D-69: allowed if any role is)."""
    user = UserFactory.create(roles=list(roles))
    client = APIClient()
    client.force_authenticate(user)

    response = _call(client, case, _url(case, user), user)

    if any(case.allowed_for(role) for role in roles):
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


# --- T-46: every route registered, every matrix cell exercised (CA-02, ENF-06) ----------------

# Routes outside the matrix, each with its reason. Nothing else may stay unregistered.
EXEMPT_ROUTES: dict[str, str] = {
    "api/health": "public liveness probe, no data (T-02)",
    "api/schema": "OpenAPI schema: 404 unless API_DOCS_ENABLED (dev only)",
    "api/docs": "Swagger UI: 404 unless API_DOCS_ENABLED (dev only)",
    "api/auth/login": "authentication itself: anonymous by design (accounts tests)",
    "api/auth/refresh": "authentication itself: refresh cookie, anonymous by design",
    "api/auth/logout": "authentication itself: ends the caller's own session",
    "api/auth/me": "the caller's own profile, every authenticated role (accounts tests)",
    "api/auth/change-password": "the caller's own password, every role (D-19, accounts tests)",
    "api/auth/password-reset": "anonymous reset request by design (accounts tests)",
    "api/auth/password-reset/confirm": "anonymous reset with a single-use token (accounts tests)",
}
TEST_ONLY_PREFIXES = ("api/_test/", "^api/_test/", "api/chatter/memo/")  # tests_support only

SAMPLE_ID = "0f1e2d3c-4b5a-4968-8776-655443322110"


def _api_routes(patterns=None, prefix: str = "") -> Iterator[tuple[str, str]]:
    """(route, method) of every API endpoint, as Django's resolver spells the route."""
    for pattern in get_resolver().url_patterns if patterns is None else patterns:
        if isinstance(pattern, URLResolver):
            yield from _api_routes(pattern.url_patterns, prefix + str(pattern.pattern))
            continue
        assert isinstance(pattern, URLPattern)
        route = prefix + str(pattern.pattern)
        if "api/" not in route:
            continue
        callback = pattern.callback
        actions = getattr(callback, "actions", None)
        view_class = getattr(callback, "cls", None) or getattr(callback, "view_class", None)
        if actions:
            methods = set(actions)
        elif view_class is not None:
            methods = {m for m in view_class.http_method_names if hasattr(view_class, m)}
        else:  # a plain function view: the route itself is what is checked
            methods = {"get"}
        for method in methods - {"head", "options"}:
            yield route, method


def _case_route(case: EndpointCase) -> str:
    path = case.path.format(obj=SAMPLE_ID).split("?")[0]
    return resolve(path).route


def _unregistered(cases: list[EndpointCase]) -> list[tuple[str, str]]:
    registered = {(_case_route(case), case.method) for case in cases}
    return sorted(
        (route, method)
        for route, method in set(_api_routes())
        if (route, method) not in registered
        and route not in EXEMPT_ROUTES
        and not route.startswith(TEST_ONLY_PREFIXES)
    )


def test_ca02_every_api_route_is_registered():
    missing = _unregistered(ENDPOINT_CASES)

    assert missing == [], f"Add an EndpointCase to matrix_registry.py for: {missing}"


def test_ca02_every_exemption_names_a_real_route():
    """A stale exemption could hide a new endpoint with the same name."""
    route_names = {route for route, _method in _api_routes()}

    assert set(EXEMPT_ROUTES) <= route_names


def test_ca02_route_sweep_reports_a_route_without_case():
    """The sweep is not vacuous: drop the only case of a route and it is reported."""
    cases = [case for case in ENDPOINT_CASES if case.path != "/api/audit/facets"]

    assert _unregistered(cases) == [("api/audit/facets", "get")]


def test_ca02_every_matrix_cell_is_exercised():
    """100 % of the §3.2 cells: each case runs for the 4 roles, so one case per action tests
    the whole row; author/own cells also need another owner's record, read cells a GET."""
    by_action: dict[str, list[EndpointCase]] = {}
    for case in ENDPOINT_CASES:
        by_action.setdefault(case.action, []).append(case)

    assert set(MATRIX) - set(by_action) == set()
    for action, row in MATRIX.items():
        perms = set(row.perms.values())
        cases = by_action[action]
        if perms & {Perm.AUTHOR, Perm.OWN}:
            assert any(c.scoped and c.scope == "other" for c in cases), action
        if Perm.READ in perms:
            assert any(c.method.upper() in SAFE_METHODS for c in cases), action
