"""Per-year sequence numbers without gaps or duplicates (RG-07, and later invoice numbers).

    next_value("patient", 2026) → 1, 2, 3 …

The counter row is created if missing (`INSERT … ON CONFLICT DO NOTHING`, safe when two
requests start the same year at once), then locked with `SELECT … FOR UPDATE` until the
caller's transaction ends: concurrent callers wait for each other, and a rolled-back
transaction gives its number back, so the sequence has no holes.
"""

from django.db import transaction

from common.models import YearlyCounter


def next_value(key: str, year: int) -> int:
    """The next number of `key` for `year`. Must run inside the transaction that uses it."""
    if not transaction.get_connection().in_atomic_block:
        raise RuntimeError("next_value() must be called inside transaction.atomic()")
    YearlyCounter.objects.bulk_create(
        [YearlyCounter(key=key, year=year, last_value=0)], ignore_conflicts=True
    )
    counter = YearlyCounter.objects.select_for_update().get(key=key, year=year)
    counter.last_value += 1
    counter.save(update_fields=["last_value"])
    return counter.last_value
