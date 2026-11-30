"""Endpoints exercised by the generated permission tests (CA-02, ENF-06).

Every task that adds an endpoint appends its cases here: one `EndpointCase` per (endpoint,
method). `test_ca02_matrix_generated` then runs each case for the four roles and asserts
allowed → 2xx, forbidden → 403 in the standard error format, anonymous → 401.

For `author` / `own` actions, give `make_object(owner)` and add the case twice, with
`scope="self"` (the record belongs to the caller) and `scope="other"` (it belongs to another
user): the second one must be refused even to the role that has the action.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal

from rest_framework.permissions import SAFE_METHODS

from accounts.models import User
from common.permissions_matrix import MATRIX, Perm


@dataclass(frozen=True)
class EndpointCase:
    action: str
    method: Literal["get", "post", "put", "patch", "delete"]
    path: str  # "{obj}" is replaced by the id of the object built by make_object
    payload: dict[str, Any] | None = None
    make_object: Callable[[User], Any] | None = None
    scope: Literal["self", "other"] = "self"

    @property
    def id(self) -> str:
        suffix = f"-{self.scope}" if self.make_object else ""
        return f"{self.action}-{self.method.upper()}-{self.path}{suffix}"

    def allowed_for(self, role: str) -> bool:
        perm = MATRIX[self.action].perms[role]  # type: ignore[index]
        if perm == Perm.YES:
            return True
        if perm == Perm.READ:
            return self.method.upper() in SAFE_METHODS
        if perm in (Perm.AUTHOR, Perm.OWN):
            return self.make_object is None or self.scope == "self"
        return False


def _memo(owner: User) -> Any:
    from tests_support.factories import MemoFactory

    return MemoFactory.create(doctor=owner)


def _person(owner: User) -> Any:
    from tests_support.factories import PersonFactory

    return PersonFactory.create()


def _scoped(
    action: str, method: Any, path: str, payload: dict[str, Any] | None = None
) -> list[EndpointCase]:
    return [
        EndpointCase(action, method, path, payload, make_object=_memo, scope=scope)
        for scope in ("self", "other")
    ]


ENDPOINT_CASES: list[EndpointCase] = [
    # T-10 probes (tests_support), one per permission kind. Real endpoints are added by
    # the tasks that build them (T-08 accounts first).
    EndpointCase("accounts.manage", "get", "/api/_test/accounts-probe"),
    EndpointCase("accounts.manage", "post", "/api/_test/accounts-probe", {}),
    EndpointCase("audit.view", "get", "/api/_test/audit-probe"),
    EndpointCase("audit.view", "post", "/api/_test/audit-probe", {}),
    *_scoped("clinical_drafts.edit", "get", "/api/_test/draft-memos/{obj}"),
    *_scoped(
        "clinical_drafts.edit",
        "patch",
        "/api/_test/draft-memos/{obj}",
        {"title": "Revue", "version": 1},
    ),
    *_scoped("appointments.manage", "get", "/api/_test/agenda-memos/{obj}"),
    *_scoped(
        "appointments.manage",
        "patch",
        "/api/_test/agenda-memos/{obj}",
        {"title": "Revue", "version": 1},
    ),
    # T-11: audit log (read only for Responsable and Admin) and chatter (D-12).
    EndpointCase("audit.view", "get", "/api/audit/events"),
    EndpointCase("audit.view", "post", "/api/audit/events", {}),
    EndpointCase("audit.view", "get", "/api/audit/events/export"),
    EndpointCase("patients.view", "get", "/api/chatter/person/{obj}", make_object=_person),
    EndpointCase(
        "patients.manage",
        "post",
        "/api/chatter/person/{obj}",
        {"text": "Rappeler le patient"},
        make_object=_person,
    ),
]
