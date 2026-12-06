"""Global search of the command palette (EF-69, T-54).

One query, up to `LIMIT` results per section, and only the sections the caller's role may
read (cahier §3.2): patients (`patients.view`), appointments (`agenda.view`), invoices
(`billing.view`). A section the role may not read is absent, not empty. Every result carries
administrative data only: patients are found by name, phone, CIN or file number — never by a
clinical field — and no clinical field is returned, whatever the role. A role without
`patients.view` (the Responsable, D-10: no contact data) finds appointments and invoices by
name, file number or invoice number only, never by phone or CIN. The app screens are listed
by the frontend from its own registry (no data involved).
"""

from typing import Any

from django.db.models import F, Func, Q, QuerySet, Value
from django.db.models.functions import Lower
from django.utils import timezone

from accounts.models import User
from billing.models import Invoice, InvoiceStatus
from common.permissions_matrix import Perm, permission_for
from patients.models import Patient, PatientStatus
from patients.services import apply_search
from scheduling.models import Appointment, AppointmentStatus

LIMIT = 5
MIN_LENGTH = 2
MAX_LENGTH = 100


def _patient(patient: Patient) -> dict[str, Any]:
    return {
        "id": patient.id,
        "file_number": patient.file_number,
        "first_name": patient.first_name,
        "last_name": patient.last_name,
    }


def _unaccented(expression: Any) -> Func:
    return Lower(Func(expression, function="public.unaccent"))


def _matching_patients(query: str, contact: bool) -> QuerySet[Patient]:
    """Patients matching `query`. With `contact` (roles with `patients.view`), the EF-14
    search: name, file number, CIN, phone. Without (D-10), every word must appear in the last
    name, first name or file number."""
    patients = Patient.objects.all()
    if contact:
        return apply_search(patients, query)
    condition = Q()
    for word in query.split():
        needle = _unaccented(Value(word))
        condition &= Q(_ln__contains=needle) | Q(_fn__contains=needle) | Q(_file__contains=needle)
    return patients.annotate(
        _ln=_unaccented(F("last_name")),
        _fn=_unaccented(F("first_name")),
        _file=Lower(F("file_number")),
    ).filter(condition)


def _patients(query: str, contact: bool) -> list[dict[str, Any]]:
    found = _matching_patients(query, contact).filter(status=PatientStatus.ACTIVE)
    return [
        {**_patient(patient), "birth_date": patient.birth_date}
        for patient in found.order_by("last_name", "first_name", "file_number")[:LIMIT]
    ]


def _appointments(query: str, contact: bool) -> list[dict[str, Any]]:
    """Upcoming appointments first (soonest first), then the most recent past ones."""
    matching = _matching_patients(query, contact).values("pk")
    found = Appointment.objects.filter(patient__in=matching).select_related("patient", "doctor")
    now = timezone.now()
    rows = list(found.filter(start__gte=now).order_by("start", "id")[:LIMIT])
    if len(rows) < LIMIT:
        rows += list(found.filter(start__lt=now).order_by("-start", "id")[: LIMIT - len(rows)])
    return [
        {
            "id": appointment.id,
            "start": appointment.start,
            "end": appointment.end,
            "status": appointment.status,
            "status_label": str(AppointmentStatus(appointment.status).label),
            "doctor": appointment.doctor_id,
            "doctor_name": appointment.doctor.get_full_name() or appointment.doctor.email,
            "patient": _patient(appointment.patient),
        }
        for appointment in rows
    ]


def _invoices(query: str, contact: bool) -> list[dict[str, Any]]:
    """By number (« FAC-2026-00042 », « 00042 ») or by patient; archived drafts hidden."""
    condition = Q(patient__in=_matching_patients(query, contact).values("pk"))
    number = query.strip().upper()
    if number:
        condition |= Q(number__contains=number)
    found = (
        Invoice.objects.filter(condition, is_archived=False)
        .select_related("patient")
        .order_by("-created_at", "-id")[:LIMIT]
    )
    return [
        {
            "id": invoice.id,
            "number": invoice.number,
            "status": invoice.status,
            "status_label": str(InvoiceStatus(invoice.status).label),
            "total": invoice.total,
            "patient": _patient(invoice.patient),
        }
        for invoice in found
    ]


SECTIONS = (
    ("patients", "patients.view", _patients),
    ("appointments", "agenda.view", _appointments),
    ("invoices", "billing.view", _invoices),
)


def global_search(user: User, query: str) -> dict[str, list[dict[str, Any]]]:
    """The sections `user` may read, each with up to `LIMIT` matches of `query`."""
    contact = permission_for(user, "patients.view") != Perm.NO
    return {
        key: find(query, contact)
        for key, action, find in SECTIONS
        if permission_for(user, action) != Perm.NO
    }
