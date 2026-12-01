"""DRF permission classes backed by the matrix (cahier §3.2-3.3, D-08, CA-02, ENF-06).

- `MatrixPermission` is the project default: a view is denied (403) unless it maps its
  actions to matrix actions in `permission_actions`. Unauthenticated requests get 401.
- `HasAction("x")` builds a permission class for a view with a single action.
- `PublicEndpoint` is the only way to make a view reachable without login. It is greppable
  and `test_t10_public_endpoints_are_exactly_the_allowed_list` pins the list of such views.
"""

from typing import Any, ClassVar

from django.conf import settings
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import (
    SAFE_METHODS,
    AllowAny,
    BasePermission,
    IsAuthenticated,
)
from rest_framework.request import Request

from common.permissions_matrix import Perm, check_action, is_owner, permission_for

FORCED_CHANGE_MESSAGE = "Vous devez changer votre mot de passe avant de continuer."
CSRF_FAILED = "Requête refusée : elle ne provient pas de l’application MediCAB."


class PublicEndpoint(AllowAny):
    """Explicit marker for views reachable without authentication (health, login, …)."""


class SelfServiceEndpoint(IsAuthenticated):
    """Marker for the few views any authenticated user reaches about their own account
    (`auth/me`, `auth/change-password` — D-43). Not a matrix row, and allowed while a
    password change is forced (D-19). The list of such views is pinned by a test."""


class CookieCsrfGuard(BasePermission):
    """D-20 / ENF-04: endpoints that read the refresh cookie require the header
    `X-Requested-With: MediCAB` and an `Origin` equal to the application's origin."""

    def has_permission(self, request: Request, view: Any) -> bool:
        header_ok = request.headers.get("X-Requested-With") == settings.AUTH_CSRF_HEADER_VALUE
        origin_ok = request.headers.get("Origin") == settings.APP_ORIGIN
        if header_ok and origin_ok:
            return True
        raise PermissionDenied(detail=CSRF_FAILED, code="csrf_failed")


class MatrixPermission(BasePermission):
    """Checks the action a view declares against the matrix.

    Views map each viewset action (`list`, `retrieve`, a custom `@action`…) or, for plain
    APIViews, each HTTP method in lower case (`get`, `post`…) to a matrix action:

        permission_actions = {"list": "patients.view", "create": "patients.manage"}

    Anything not mapped is denied (fail closed). `author` and `own` are checked on the object
    through the model's `permission_owner_field`; for writes without an object (creation),
    services call `common.permissions_matrix.require_own`.
    """

    fixed_action: ClassVar[str | None] = None

    def action_for(self, request: Request, view: Any) -> str | None:
        if self.fixed_action is not None:
            return self.fixed_action
        mapping: dict[str, str] = getattr(view, "permission_actions", None) or {}
        key = getattr(view, "action", None) or (request.method or "").lower()
        return mapping.get(key)

    def _perm(self, request: Request, view: Any) -> Perm:
        action = self.action_for(request, view)
        if action is None:
            return Perm.NO
        return permission_for(request.user, action)

    def has_permission(self, request: Request, view: Any) -> bool:
        if not getattr(request.user, "is_authenticated", False):
            return False  # DRF answers 401 when no credentials were accepted
        if getattr(request.user, "must_change_password", False):
            # D-19: nothing but auth/me, auth/change-password and auth/logout until then.
            raise PermissionDenied(detail=FORCED_CHANGE_MESSAGE, code="password_change_required")
        perm = self._perm(request, view)
        if perm == Perm.NO:
            return False
        if perm == Perm.READ:
            return request.method in SAFE_METHODS
        return True

    def has_object_permission(self, request: Request, view: Any, obj: Any) -> bool:
        perm = self._perm(request, view)
        if perm in (Perm.AUTHOR, Perm.OWN):
            return is_owner(request.user, obj)
        return perm != Perm.NO


def HasAction(action: str) -> type[MatrixPermission]:
    """Permission class for a single-action view: `permission_classes = [HasAction("x")]`."""
    check_action(action)
    return type(f"HasAction[{action}]", (MatrixPermission,), {"fixed_action": action})
