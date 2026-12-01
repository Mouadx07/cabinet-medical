from django.conf import settings
from django.db import models

from common.models import BaseModel


class Gadget(BaseModel):
    """Dummy business model used to test BaseModel, locking, errors and pagination."""

    name = models.CharField(max_length=50)
    color = models.CharField(max_length=20, blank=True)

    def __str__(self) -> str:
        return self.name


class Memo(BaseModel):
    """Dummy record owned by a doctor, with one clinical field (T-10: author/own, RG-30)."""

    permission_owner_field = "doctor"

    doctor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    title = models.CharField(max_length=50)
    diagnosis = models.TextField(blank=True)  # registered as clinical in TestsSupportConfig

    def __str__(self) -> str:
        return self.title


class Person(BaseModel):
    """Dummy patient-like record, to test the D-10 field whitelist for the Responsable."""

    first_name = models.CharField(max_length=50)
    last_name = models.CharField(max_length=50)
    file_number = models.CharField(max_length=20)
    phone = models.CharField(max_length=20, blank=True)

    def __str__(self) -> str:
        return self.file_number


class PatientLink(BaseModel):
    """Dummy record attached to a patient, standing in for appointments, consultations,
    documents and invoices until their tasks land (T-22: EF-16 merge, EF-18 counts)."""

    patient = models.ForeignKey(
        "patients.Patient", on_delete=models.PROTECT, related_name="test_links"
    )
    label = models.CharField(max_length=50)

    def __str__(self) -> str:
        return self.label
