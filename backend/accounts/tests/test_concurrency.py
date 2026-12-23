"""D-69: a change of roles racing with a token refresh or with another change of roles.

Two threads, each with its own connection, must see committed data: the rows are written and
removed by helper threads outside the test transaction, as in scheduling.tests.test_concurrency.
The audit log is replaced (its rows can never be deleted); the audit of a change of roles is
tested in test_roles. Each scenario forces its order with events, so none depends on timing.
"""

import threading
from collections.abc import Callable, Iterator
from typing import Any

import pytest
from django.db import connection, transaction
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken

from accounts import auth_services, services
from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from common.errors import BusinessRuleError

pytestmark = [pytest.mark.django_db, pytest.mark.committed_data]

TIMEOUT = 20


class Worker(threading.Thread):
    """Runs `work` on its own connection; `result()` returns its value or raises its error."""

    def __init__(self, work: Callable[[], Any]) -> None:
        super().__init__(daemon=True)
        self._work = work
        self._value: Any = None
        self._error: BaseException | None = None
        self.start()

    def run(self) -> None:
        try:
            self._value = self._work()
        except BaseException as exc:  # re-raised in the test thread
            self._error = exc
        finally:
            connection.close()

    def result(self) -> Any:
        self.join(TIMEOUT)
        assert not self.is_alive(), "blocked thread"
        if self._error is not None:
            raise self._error
        return self._value


class Paused(Worker):
    """Runs `work` in a transaction that stays open until `finish()`."""

    def __init__(self, work: Callable[[], Any]) -> None:
        self._done, self._release = threading.Event(), threading.Event()

        def held() -> Any:
            try:
                with transaction.atomic():
                    value = work()
                    self._done.set()
                    self._release.wait(TIMEOUT)
                    return value
            finally:
                self._done.set()

        super().__init__(held)
        assert self._done.wait(TIMEOUT)

    def finish(self) -> Any:
        self._release.set()
        return self.result()


@pytest.fixture
def committed_users(monkeypatch) -> Iterator[Callable[..., User]]:
    monkeypatch.setattr("audit.services.log_change", lambda *args, **kwargs: None)
    created: list[User] = []

    def create(*roles: Role) -> User:
        user = Worker(lambda: UserFactory.create(roles=list(roles))).result()
        created.append(user)
        return user

    def cleanup() -> None:
        ids = [user.pk for user in created]
        BlacklistedToken.objects.filter(token__user__in=ids).delete()
        OutstandingToken.objects.filter(user__in=ids).delete()
        User.objects.filter(pk__in=ids).update(created_by=None, updated_by=None)
        User.objects.filter(pk__in=ids).delete()

    yield create
    Worker(cleanup).result()


@pytest.mark.parametrize("replayed", [False, True], ids=["first-use", "grace-replay"])
def test_d69_d17_a_refresh_under_way_does_not_survive_a_change_of_roles(committed_users, replayed):
    admin, user = committed_users(Role.ADMIN), committed_users(Role.MEDECIN)
    token = Worker(lambda: auth_services._open_session(user)).result().refresh
    if replayed:  # rotated less than 10 s ago: still accepted (D-17)
        Worker(lambda: auth_services.refresh(token)).result()

    refresh = Paused(lambda: auth_services.refresh(token))
    change = Worker(
        lambda: services.change_roles(admin, user, user.version, [Role.MEDECIN, Role.RESPONSABLE])
    )
    change.join(1)  # it waits for the refresh; without the lock it would have finished
    session = refresh.finish()

    assert change.result().roles == [Role.MEDECIN, Role.RESPONSABLE]
    with pytest.raises(auth_services.SessionExpired):
        Worker(lambda: auth_services.refresh(session.refresh)).result()


@pytest.mark.parametrize("role", [Role.RESPONSABLE, Role.ADMIN])
def test_d69_rg04_two_simultaneous_removals_keep_one_holder(committed_users, role):
    actor, first, second = (committed_users(Role.SECRETAIRE), *map(committed_users, [role, role]))

    def remove(target: User) -> User:
        return services.change_roles(actor, target, target.version, [Role.MEDECIN])

    one = Paused(lambda: remove(first))
    other = Worker(lambda: remove(second))
    other.join(1)
    assert other.is_alive()  # waits for the first change instead of counting two holders
    one.finish()

    with pytest.raises(BusinessRuleError) as refused:
        other.result()
    assert refused.value.get_codes() == services.PROTECTED_ROLES[role][0]
    active = Worker(
        lambda: list(User.objects.filter(roles__contains=[role], is_active=True))
    ).result()
    assert active == [second]
