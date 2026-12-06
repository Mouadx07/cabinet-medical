"""CA-03: two bookings racing for one slot may deadlock in PostgreSQL while it checks the
exclusion constraints (RG-08, RG-11). The victim must not answer 500: its write is retried,
and the retry meets the committed winner → the usual 409 with the next free slots.

Seen as a flaky 500 in test_ca03_twenty_parallel_bookings_exactly_one_succeeds under load;
reproduced here deterministically with a write that loses the deadlock first.
"""

from collections.abc import Callable
from typing import Any

import psycopg.errors
import pytest
from django.db import OperationalError

from scheduling import services
from scheduling.tests.factories import at

pytestmark = pytest.mark.django_db

SLOT: dict[str, Any] = {
    "doctor_id": None,
    "patient_id": None,
    "start": at(10),
    "duration": 20,
    "exclude_id": None,
}


def _db_error(cause: Exception) -> OperationalError:
    """What Django raises for a psycopg error: the driver error is the `__cause__`."""
    error = OperationalError(str(cause))
    error.__cause__ = cause
    return error


def _failing(times: int, cause: Callable[[], Exception]) -> tuple[Callable[[], str], list[int]]:
    calls: list[int] = []

    def write() -> str:
        calls.append(1)
        if len(calls) <= times:
            raise _db_error(cause())
        return "written"

    return write, calls


def test_ca03_write_that_loses_a_deadlock_is_retried() -> None:
    write, calls = _failing(1, lambda: psycopg.errors.DeadlockDetected("deadlock detected"))

    assert services._write_or_conflict(write, **SLOT) == "written"
    assert len(calls) == 2


def test_ca03_deadlock_retries_are_bounded() -> None:
    write, calls = _failing(99, lambda: psycopg.errors.DeadlockDetected("deadlock detected"))

    with pytest.raises(OperationalError):
        services._write_or_conflict(write, **SLOT)
    assert len(calls) == services.DEADLOCK_RETRIES + 1


def test_ca03_other_database_errors_are_not_retried() -> None:
    write, calls = _failing(1, lambda: psycopg.errors.QueryCanceled("canceling statement"))

    with pytest.raises(OperationalError):
        services._write_or_conflict(write, **SLOT)
    assert len(calls) == 1
