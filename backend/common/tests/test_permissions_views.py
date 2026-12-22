"""ENF-06 / CA-02: every API view declares a matrix action or is explicitly public, and the
list of public views is pinned (nothing becomes public by accident)."""

from collections.abc import Iterator
from typing import Any

import pytest
from django.urls import URLPattern, URLResolver, get_resolver
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.test import APIClient
from rest_framework.views import APIView

from accounts.models import Role
from accounts.tests.factories import UserFactory
from common.errors import MESSAGES
from common.permissions import (
    HasAction,
    MatrixPermission,
    PublicEndpoint,
    SelfServiceEndpoint,
)
from common.permissions_matrix import MATRIX
from tests_support.factories import MemoFactory

# Every view reachable without login (T-09 added the auth views; logout is public, D-43).
# Nothing else without a decision.
PUBLIC_VIEWS = {
    "health",
    "schema",
    "docs",
    "auth-login",
    "auth-refresh",
    "auth-logout",
    "auth-password-reset",
    "auth-password-reset-confirm",
    # Prometheus scrape (T-64, D-66): internal only (`metrics` network), nginx answers 404.
    "metrics",
}
# Views any authenticated user reaches about their own account, outside the matrix (D-43).
SELF_SERVICE_VIEWS = {"auth-me", "auth-change-password"}

FORBIDDEN = {"code": "permission_denied", "message": MESSAGES["permission_denied"], "fields": {}}


def _iter_views(patterns: list[Any], prefix: str = "") -> Iterator[tuple[str, str | None, Any]]:
    for pattern in patterns:
        if isinstance(pattern, URLResolver):
            yield from _iter_views(pattern.url_patterns, prefix + str(pattern.pattern))
        elif isinstance(pattern, URLPattern):
            yield prefix + str(pattern.pattern), pattern.name, pattern.callback


def api_views(urlconf: str) -> list[tuple[str, str | None, type[APIView], dict[str, str] | None]]:
    views = []
    for route, name, callback in _iter_views(get_resolver(urlconf).url_patterns):
        cls = getattr(callback, "cls", None)
        assert cls is not None and issubclass(cls, APIView), f"{route}: not a DRF view"
        views.append((route, name, cls, getattr(callback, "actions", None)))
    return views


def _classes(cls: type[APIView]) -> list[type]:
    return [perm for perm in cls.permission_classes if isinstance(perm, type)]


def is_public(cls: type[APIView]) -> bool:
    return any(issubclass(perm, PublicEndpoint) for perm in _classes(cls))


def is_self_service(cls: type[APIView]) -> bool:
    perms = _classes(cls)
    return bool(perms) and all(issubclass(perm, SelfServiceEndpoint) for perm in perms)


def declaration_problems(cls: type[APIView], actions: dict[str, str] | None) -> list[str]:
    """Why a non-public view does not fully declare its matrix actions (empty = fine)."""
    problems = []
    if len(_classes(cls)) != len(cls.permission_classes):
        problems.append("composed permission (A & B): declare the action with HasAction instead")
    perms = _classes(cls)
    for perm in perms:
        if issubclass(perm, AllowAny) and not issubclass(perm, PublicEndpoint):
            problems.append(f"{perm.__name__} without the PublicEndpoint marker")
    matrix_perms: list[type[MatrixPermission]] = [
        perm for perm in perms if issubclass(perm, MatrixPermission)
    ]
    if not matrix_perms:
        return [*problems, "no matrix permission"]
    for perm in matrix_perms:
        if perm.fixed_action is not None:
            continue
        mapping: dict[str, str] = getattr(cls, "permission_actions", None) or {}
        if actions is not None:
            needed = set(actions.values())
        else:
            needed = {
                method
                for method in cls.http_method_names
                if method not in ("options", "head") and hasattr(cls, method)
            }
        problems += [f"'{key}' not mapped" for key in sorted(needed - set(mapping))]
        problems += [
            f"unknown action {action!r}" for action in mapping.values() if action not in MATRIX
        ]
    return problems


def test_t10_public_endpoints_are_exactly_the_allowed_list():
    public = {name for _, name, cls, _ in api_views("config.urls") if is_public(cls)}

    assert public == PUBLIC_VIEWS


def test_d43_self_service_endpoints_are_exactly_the_pinned_list():
    self_service = {name for _, name, cls, _ in api_views("config.urls") if is_self_service(cls)}

    assert self_service == SELF_SERVICE_VIEWS


def test_enf06_every_api_view_declares_a_matrix_action():
    problems = {
        route: declaration_problems(cls, actions)
        for route, _, cls, actions in api_views("config.urls")
        if not is_public(cls) and not is_self_service(cls)
    }

    assert {route: found for route, found in problems.items() if found} == {}


def test_enf06_declaration_check_catches_undeclared_views():
    """The check above really detects views without matrix declaration (test-only views)."""
    flagged = {
        name
        for _, name, cls, actions in api_views("tests_support.urls")
        if not is_public(cls) and declaration_problems(cls, actions)
    }

    assert {"gadget-list", "gadget-detail", "crash", "unmapped"} <= flagged
    assert (
        not {"accounts-probe", "audit-probe", "draft-memo-detail", "agenda-memo-detail"} & flagged
    )


def test_enf06_declaration_check_flags_bare_allow_any_and_unknown_actions():
    class Open(APIView):
        permission_classes = [AllowAny]

        def get(self, request: Any) -> None: ...

    class Typo(APIView):
        permission_classes = [MatrixPermission]
        permission_actions = {"get": "patients.voir"}

        def get(self, request: Any) -> None: ...

    assert "AllowAny without the PublicEndpoint marker" in declaration_problems(Open, None)
    assert declaration_problems(Typo, None) == ["unknown action 'patients.voir'"]


def test_enf06_declaration_check_flags_composed_permissions():
    class Composed(APIView):
        permission_classes = [IsAuthenticated & HasAction("audit.view")]

        def get(self, request: Any) -> None: ...

    assert declaration_problems(Composed, None)[0].startswith("composed permission")


@pytest.mark.django_db
@pytest.mark.parametrize("role", Role.values)
def test_t10_view_without_mapping_denies(role):
    client = APIClient()
    client.force_authenticate(UserFactory.create(role=role))

    response = client.get("/api/_test/unmapped")

    assert response.status_code == 403
    assert response.json() == FORBIDDEN


@pytest.mark.django_db
def test_t10_health_stays_public():
    assert APIClient().get("/api/health").status_code in (200, 503)


@pytest.mark.django_db
def test_t10_denied_responses_use_error_format():
    doctor, other_doctor = (
        UserFactory.create(role=Role.MEDECIN),
        UserFactory.create(role=Role.MEDECIN),
    )
    manager = UserFactory.create(role=Role.RESPONSABLE)
    secretary = UserFactory.create(role=Role.SECRETAIRE)
    others_memo = MemoFactory.create(doctor=other_doctor)

    def as_user(user):
        client = APIClient()
        client.force_authenticate(user)
        return client

    anonymous = APIClient().get("/api/_test/accounts-probe")
    assert anonymous.status_code == 401
    assert anonymous.json() == {
        "code": "not_authenticated",
        "message": MESSAGES["not_authenticated"],
        "fields": {},
    }

    denied = [
        as_user(secretary).get("/api/_test/accounts-probe"),  # no
        as_user(manager).post("/api/_test/audit-probe", {}, format="json"),  # read + POST
        as_user(doctor).get(f"/api/_test/draft-memos/{others_memo.pk}"),  # author mismatch
        as_user(doctor).get(f"/api/_test/agenda-memos/{others_memo.pk}"),  # own mismatch
    ]
    for response in denied:
        assert response.status_code == 403
        assert response.json() == FORBIDDEN
