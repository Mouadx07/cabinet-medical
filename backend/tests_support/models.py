from django.db import models

from common.models import BaseModel


class Gadget(BaseModel):
    """Dummy business model used to test BaseModel, locking, errors and pagination."""

    name = models.CharField(max_length=50)
    color = models.CharField(max_length=20, blank=True)

    def __str__(self) -> str:
        return self.name
