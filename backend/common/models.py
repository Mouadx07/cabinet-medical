"""Base model shared by every business entity (cahier §11, RG-26, D-23)."""

import uuid

from django.conf import settings
from django.db import models


class BaseModel(models.Model):
    """UUID key, timestamps (UTC, RG-29), authorship and an optimistic-locking version.

    Updates must go through `common.locking.update_with_version` so that `version`
    is checked and incremented (RG-26).
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        editable=False,
        on_delete=models.PROTECT,
        related_name="+",
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        editable=False,
        on_delete=models.PROTECT,
        related_name="+",
    )
    version = models.PositiveIntegerField(default=1, editable=False)

    class Meta:
        abstract = True


class YearlyCounter(models.Model):
    """Last number handed out for one sequence and one year (`common.counters.next_value`).

    Technical bookkeeping, not a business entity: no BaseModel fields.
    """

    key = models.CharField(max_length=32)
    year = models.PositiveSmallIntegerField()
    last_value = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["key", "year"], name="yearly_counter_key_year_uniq")
        ]

    def __str__(self) -> str:
        return f"{self.key}/{self.year}: {self.last_value}"
