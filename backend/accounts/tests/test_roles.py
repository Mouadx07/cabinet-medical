"""D-69: one account, one or more roles (allowed sets, last holders, tokens, audit, migration)."""

import importlib
from itertools import combinations

import pytest
from django.db import IntegrityError, connection, transaction
from django.db.migrations.executor import MigrationExecutor
from rest_framework.test import APIClient

from accounts import services
from accounts.models import ALLOWED_ROLE_SETS, Role, User
from accounts.tests.auth_helpers import login, refresh, refresh_cookie, use_cookie
from accounts.tests.factories import TEST_PASSWORD, UserFactory
from audit.models import AuditAction, AuditEvent
from audit.services import log
from common.errors import BusinessRuleError

pytestmark = pytest.mark.django_db

M, S, R, A = Role.MEDECIN, Role.SECRETAIRE, Role.RESPONSABLE, Role.ADMIN
ALLOWED = [list(roles) for roles in ALLOWED_ROLE_SETS]
#: Every other set of 2 to 4 roles.
FORBIDDEN = [
    list(roles)
    for size in (2, 3, 4)
    for roles in combinations(Role.values, size)
    if list(roles) not in ALLOWED
]


@pytest.fixture
def admin() -> User:
    return UserFactory.create(role=A)


@pytest.fixture
def client(admin: User) -> APIClient:
    api = APIClient()
    api.force_authenticate(admin)
    return api


def new_account(roles: object) -> dict[str, object]:
    return {
        "email": "salma.bennani@medicab.test",
        "first_name": "Salma",
        "last_name": "Bennani",
        "roles": roles,
        "password": "Cabinet-Provisoire-2026",
    }


def _change(client: APIClient, user: User, roles: list[str], version: int = 1):
    return client.post(
        f"/api/users/{user.pk}/roles", {"roles": roles, "version": version}, format="json"
    )


# --- Allowed sets: database and API ---------------------------------------------------------


def test_d69_allowed_sets_are_exactly_the_six_decided():
    assert ALLOWED == [[M], [S], [R], [A], [M, R], [S, R]]


@pytest.mark.parametrize("roles", ALLOWED, ids="+".join)
def test_d69_database_accepts_each_allowed_set(roles):
    user = UserFactory.create(roles=list(reversed(roles)))

    user.refresh_from_db()
    assert user.roles == roles  # stored in the order of `Role`


@pytest.mark.parametrize(
    "roles",
    [*FORBIDDEN, [], [M, M], [R, M], ["DIRECTEUR"], None],
    ids=lambda roles: "+".join(roles) or "empty" if roles is not None else "null",
)
def test_d69_database_refuses_any_other_value(roles):
    """`update()` skips every Python check: the constraint alone refuses the value."""
    user = UserFactory.create()

    with pytest.raises(IntegrityError), transaction.atomic():
        User.objects.filter(pk=user.pk).update(roles=roles)


@pytest.mark.parametrize("roles", [[R, M], [S, R]], ids="+".join)
def test_d69_ef08_admin_creates_an_account_with_two_roles(client: APIClient, roles):
    response = client.post("/api/users", new_account(roles), format="json")

    assert response.status_code == 201, response.content
    ordered = sorted(roles, key=Role.values.index)
    assert response.json()["roles"] == ordered
    event = AuditEvent.objects.get(action=AuditAction.USER_CREATE)
    assert event.details == {"roles": ordered}


@pytest.mark.parametrize("roles", FORBIDDEN, ids="+".join)
def test_d69_api_refuses_a_forbidden_set_in_french(client: APIClient, roles):
    user = UserFactory.create(role=M)

    created = client.post("/api/users", new_account(roles), format="json")
    changed = _change(client, user, roles)

    for response in (created, changed):
        assert response.status_code == 400
        assert response.json()["code"] == "validation_error"
        assert response.json()["fields"] == {"roles": [services.ROLE_SET_FORBIDDEN]}
    user.refresh_from_db()
    assert (user.roles, user.version) == ([M], 1)


@pytest.mark.parametrize(
    ("roles", "message"),
    [([], services.ROLE_REQUIRED), ([M, M], services.ROLE_DUPLICATED)],
    ids=["empty", "duplicated"],
)
def test_d69_api_refuses_no_role_and_duplicates(client: APIClient, roles, message):
    response = client.post("/api/users", new_account(roles), format="json")

    assert response.status_code == 400
    assert response.json()["fields"] == {"roles": [message]}


def test_d69_services_refuse_a_forbidden_set_without_the_api(admin: User):
    from rest_framework.exceptions import ValidationError

    with pytest.raises(ValidationError):
        services.change_roles(admin, UserFactory.create(role=M), 1, [M, S])


# --- Change of roles: audit and tokens (EF-10) ------------------------------------------------


def test_d69_ef10_change_is_audited_with_roles_before_and_after(client: APIClient):
    doctor = UserFactory.create(role=M)

    response = _change(client, doctor, [M, R])

    assert response.status_code == 200, response.content
    assert response.json()["roles"] == [M, R]
    event = AuditEvent.objects.get(action=AuditAction.USER_ROLE_CHANGE)
    assert event.details == {"changes": [{"field": "roles", "old": [M], "new": [M, R]}]}


def test_d69_ef57_actor_role_is_the_joined_roles():
    user = UserFactory.create(roles=[M, R])

    assert log(user, AuditAction.LOGIN_SUCCESS, user).actor_role == "MEDECIN+RESPONSABLE"
    assert log(None, AuditAction.LOGIN_FAILURE).actor_role == ""


def test_d69_change_of_roles_revokes_the_refresh_tokens(client: APIClient):
    doctor = UserFactory.create(role=M)
    session = APIClient()
    login(session, doctor.email)

    assert _change(client, doctor, [M, R]).status_code == 200

    response = refresh(session)
    assert response.status_code == 401
    assert response.json()["code"] == "session_expired"
    assert login(session, doctor.email).json()["user"]["roles"] == [M, R]
    assert refresh(session).status_code == 200  # the new session is a normal one


def test_d69_d17_change_of_roles_also_ends_the_rotation_grace(client: APIClient):
    """A token rotated less than 10 s before the change must not open a new session."""
    doctor = UserFactory.create(role=M)
    session = APIClient()
    login(session, doctor.email)
    rotated = refresh_cookie(session)
    assert refresh(session).status_code == 200

    _change(client, doctor, [R])

    use_cookie(session, rotated)
    assert refresh(session).status_code == 401


def test_d69_unchanged_roles_or_refused_change_keep_the_session(client: APIClient):
    doctor = UserFactory.create(roles=[M, R])
    session = APIClient()
    login(session, doctor.email)

    assert _change(client, doctor, [M]).status_code == 400  # the last active Responsable
    assert _change(client, doctor, [M], version=9).status_code in (400, 409)
    assert _change(client, doctor, [R, M]).status_code == 200  # same set, another order

    assert not AuditEvent.objects.filter(action=AuditAction.USER_ROLE_CHANGE).exists()
    assert refresh(session).status_code == 200


# --- The last active Responsable or administrator (D-14, D-69) ---------------------------------


@pytest.mark.parametrize("roles", [[R], [M, R], [S, R]], ids="+".join)
def test_d69_last_active_responsable_keeps_the_role_and_the_account(client: APIClient, roles):
    manager = UserFactory.create(roles=roles)
    UserFactory.create(role=R, is_active=False)  # inactive: does not count
    others = [role for role in roles if role != R] or [M]

    changed = _change(client, manager, others)
    deactivated = client.post(f"/api/users/{manager.pk}/deactivate", {"version": 1}, format="json")

    for response in (changed, deactivated):
        assert response.status_code == 400
        assert response.json() == {
            "code": "last_active_manager",
            "message": services.LAST_ACTIVE_MANAGER,
            "fields": {},
        }
    manager.refresh_from_db()
    assert (manager.roles, manager.is_active) == (roles, True)


def test_d69_last_responsable_may_gain_or_drop_another_role(client: APIClient):
    manager = UserFactory.create(role=R)

    assert _change(client, manager, [M, R]).status_code == 200
    assert _change(client, manager, [S, R], version=2).status_code == 200
    assert _change(client, manager, [R], version=3).status_code == 200


def test_d69_a_combined_responsable_counts_as_a_remaining_one(client: APIClient):
    UserFactory.create(roles=[M, R])
    manager = UserFactory.create(role=R)

    response = client.post(f"/api/users/{manager.pk}/deactivate", {"version": 1}, format="json")

    assert response.status_code == 200


def test_d69_d14_last_admin_cannot_become_responsable(admin: User):
    last = UserFactory.create(role=A)
    User.objects.filter(pk=admin.pk).update(is_active=False)

    with pytest.raises(BusinessRuleError) as raised:
        services.change_roles(admin, last, 1, [R])

    assert raised.value.get_codes() == "last_active_admin"


# --- Reading by role --------------------------------------------------------------------------


def test_d69_ef11_role_filter_finds_combined_accounts(client: APIClient):
    both = UserFactory.create(roles=[M, R])
    doctor = UserFactory.create(role=M)
    manager = UserFactory.create(role=R)

    def found(role: str) -> set[str]:
        rows = client.get("/api/users", {"role": role}).json()["results"]
        return {row["id"] for row in rows}

    assert found(M) == {str(both.pk), str(doctor.pk)}
    assert found(R) == {str(both.pk), str(manager.pk)}


def test_d69_ef25_doctor_who_is_also_responsable_is_a_doctor_of_the_agenda():
    both = UserFactory.create(roles=[M, R])
    UserFactory.create(roles=[S, R])
    api = APIClient()
    api.force_authenticate(both)

    agenda = api.get("/api/agenda/doctors").json()["results"]

    assert [row["id"] for row in agenda] == [str(both.pk)]


# --- Migration role → roles -------------------------------------------------------------------

BEFORE = [("accounts", "0004_user_preference")]
AFTER = [("accounts", "0005_user_roles")]


def _migrate(target: list[tuple[str, str]]):
    connection.check_constraints()  # no pending trigger event left by the test's own inserts
    executor = MigrationExecutor(connection)
    executor.migrate(target)
    return executor.loader.project_state(target).apps.get_model("accounts", "User")


def test_d69_migration_keeps_each_role_and_can_be_reversed():
    creator = UserFactory.create(role=A)
    ids = {role: UserFactory.create(role=role, created_by=creator).pk for role in Role}
    both = UserFactory.create(roles=[M, R]).pk

    old_user = _migrate(BEFORE)
    assert {role: old_user.objects.get(pk=pk).role for role, pk in ids.items()} == {
        role: role.value for role in Role
    }
    assert old_user.objects.get(pk=both).role == M  # the first role only

    new_user = _migrate(AFTER)
    assert {role: new_user.objects.get(pk=pk).roles for role, pk in ids.items()} == {
        role: [role.value] for role in Role
    }


def test_d69_migration_and_model_list_the_same_sets():
    migration = importlib.import_module("accounts.migrations.0005_user_roles")

    assert migration.ALLOWED_ROLE_SETS == ALLOWED


def test_d69_create_user_accepts_roles():
    user = User.objects.create_user("a@medicab.test", TEST_PASSWORD, roles=[R, S])

    assert user.roles == [S, R]
    assert user.main_role == S
