"""CA-10 / RG-22: 50 invoices issued at the same time get 50 consecutive numbers.

Each emission runs in its own thread with its own database connection, so the rows must be
committed: they are written (and removed afterwards) by a helper thread in autocommit mode,
outside the test transaction, as in scheduling.tests.test_concurrency. The audit log is
append-only (RG-28, its rows cannot be deleted), so `log` is replaced by a no-op here; the
audit of an emission is tested in test_services.
"""

import re
import threading
from collections.abc import Callable
from decimal import Decimal
from typing import Any

import pytest
from django.db import connection
from django.utils import timezone

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from billing import services
from billing.models import INVOICE_NUMBER_PATTERN, Invoice, InvoiceLine
from common.models import YearlyCounter
from patients.models import Patient
from patients.tests.factories import PatientFactory
from settings_app.models import Act
from settings_app.tests.factories import ActFactory

pytestmark = [pytest.mark.django_db, pytest.mark.committed_data]

PARALLEL = 50


def _in_thread[T](work: Callable[[], T]) -> T:
    """Run `work` on a fresh connection (autocommit) and close it afterwards."""
    outcome: dict[str, Any] = {}

    def run() -> None:
        try:
            outcome["value"] = work()
        except BaseException as exc:  # re-raised in the test thread
            outcome["error"] = exc
        finally:
            connection.close()

    thread = threading.Thread(target=run)
    thread.start()
    thread.join()
    if "error" in outcome:
        raise outcome["error"]
    return outcome["value"]


def test_ca10_ef47_rg22_50_concurrent_emissions_get_50_consecutive_numbers(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(services, "log", lambda *args, **kwargs: None)
    year = timezone.localdate().year
    created: dict[str, Any] = {}

    def setup() -> None:
        created["secretary"] = UserFactory.create(role=Role.SECRETAIRE)
        created["patient"] = PatientFactory.create()
        created["act"] = ActFactory.create(price=Decimal("200.00"))
        created["start"] = YearlyCounter.objects.filter(key="invoice", year=year).first()
        created["invoices"] = [
            services.create_draft(
                created["secretary"], created["patient"], lines=[{"act": created["act"]}]
            )
            for _ in range(PARALLEL)
        ]

    def cleanup() -> None:
        ids = [invoice.pk for invoice in created.get("invoices", [])]
        InvoiceLine.objects.filter(invoice_id__in=ids).delete()
        Invoice.objects.filter(pk__in=ids).delete()
        if created.get("patient") is not None:
            Patient.objects.filter(pk=created["patient"].pk).delete()
        if created.get("act") is not None:
            Act.objects.filter(pk=created["act"].pk).delete()
        if created.get("secretary") is not None:
            User.objects.filter(pk=created["secretary"].pk).delete()
        counter = created.get("start")
        if counter is None:
            YearlyCounter.objects.filter(key="invoice", year=year).delete()
        else:
            YearlyCounter.objects.filter(pk=counter.pk).update(last_value=counter.last_value)

    try:
        _in_thread(setup)
        barrier = threading.Barrier(PARALLEL)
        numbers: list[str] = []
        errors: list[BaseException] = []
        lock = threading.Lock()

        def emit(invoice: Invoice) -> None:
            try:
                barrier.wait(timeout=30)
                issued = services.issue(created["secretary"], invoice, invoice.version)
                with lock:
                    numbers.append(str(issued.number))
            except BaseException as exc:  # reported in the test thread
                errors.append(exc)
            finally:
                connection.close()

        threads = [threading.Thread(target=emit, args=(i,)) for i in created["invoices"]]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=120)
    finally:
        _in_thread(cleanup)

    assert errors == []
    assert len(numbers) == PARALLEL
    assert all(re.match(INVOICE_NUMBER_PATTERN, number) for number in numbers)
    sequence = sorted(int(number[-5:]) for number in numbers)
    first = sequence[0]
    assert sequence == list(range(first, first + PARALLEL))  # no gap, no duplicate
    assert all(number.startswith(f"FAC-{year}-") for number in numbers)
