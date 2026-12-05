"""Waiting-room billing chips (EF-31, mockup SalleAttente, T-41 note handed to T-50).

A « Terminé » card shows « Facturé » when its consultation has an invoice, else « À facturer »
and « Créer la facture » (`/apps/billing/nouvelle?consultation=`). The calendar rows carry
the consultation id and an invoice summary for the roles that run the waiting room and may
read billing (§3.2: médecin, secrétaire).
"""

from collections.abc import Callable

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from billing.models import Invoice, InvoiceStatus
from consultations.models import Consultation, ConsultationStatus
from consultations.tests.factories import ConsultationFactory
from scheduling.models import Appointment, AppointmentStatus
from scheduling.serializers import CalendarAppointmentSerializer
from scheduling.tests.factories import AppointmentFactory, at, future_day

pytestmark = pytest.mark.django_db

Client = Callable[[User], APIClient]
DAY = future_day()


def _completed(doctor: User, hour: int) -> Appointment:
    return AppointmentFactory.create(
        doctor=doctor,
        status=AppointmentStatus.DONE,
        start=at(hour, day=DAY),
        end=at(hour, 20, day=DAY),
    )


def _consultation(appointment: Appointment) -> Consultation:
    return ConsultationFactory.create(
        patient=appointment.patient,
        doctor=appointment.doctor,
        appointment=appointment,
        status=ConsultationStatus.FINALIZED,
        finalized_at=timezone.now(),
    )


def _calendar(api: APIClient) -> dict[str, dict[str, object]]:
    response = api.get(f"/api/appointments/calendar?start={DAY}&end={DAY}")
    assert response.status_code == 200
    return {row["id"]: row for row in response.json()}


@pytest.mark.parametrize("role", [Role.SECRETAIRE, Role.MEDECIN])
def test_ef31_calendar_carries_the_consultation_and_its_invoice(
    client_for: Client, doctor: User, role: str
) -> None:
    invoiced, to_invoice, no_consultation = (
        _completed(doctor, 9),
        _completed(doctor, 10),
        (_completed(doctor, 11)),
    )
    consultation = _consultation(invoiced)
    invoice = Invoice.objects.create(
        patient=invoiced.patient,
        consultation=consultation,
        number="FAC-2026-00001",
        status=InvoiceStatus.ISSUED,
        issued_at=timezone.now(),
    )
    other = _consultation(to_invoice)

    rows = _calendar(client_for(doctor if role == Role.MEDECIN else UserFactory.create(role=role)))

    assert rows[str(invoiced.pk)]["consultation"] == str(consultation.pk)
    assert rows[str(invoiced.pk)]["invoice"] == {
        "id": str(invoice.pk),
        "number": "FAC-2026-00001",
        "status": "issued",
        "status_label": "Émise",
    }
    assert rows[str(to_invoice.pk)]["consultation"] == str(other.pk)
    assert rows[str(to_invoice.pk)]["invoice"] is None
    assert rows[str(no_consultation.pk)]["consultation"] is None
    assert rows[str(no_consultation.pk)]["invoice"] is None


def test_ef31_cancelled_invoice_is_ignored_and_draft_is_shown(
    client_for: Client, secretary: User, doctor: User
) -> None:
    cancelled_only, with_draft = _completed(doctor, 9), _completed(doctor, 10)
    Invoice.objects.create(
        patient=cancelled_only.patient,
        consultation=_consultation(cancelled_only),
        number="FAC-2026-00002",
        status=InvoiceStatus.CANCELLED,  # issued, then cancelled by a credit note (EF-49)
        issued_at=timezone.now(),
    )
    draft = Invoice.objects.create(
        patient=with_draft.patient, consultation=_consultation(with_draft)
    )

    rows = _calendar(client_for(secretary))

    assert rows[str(cancelled_only.pk)]["invoice"] is None
    assert rows[str(with_draft.pk)]["invoice"] == {
        "id": str(draft.pk),
        "number": None,
        "status": "draft",
        "status_label": "Brouillon",
    }


def test_d54_archived_draft_is_ignored_so_the_card_offers_a_new_invoice(
    client_for: Client, secretary: User, doctor: User
) -> None:
    """D-54(4): an archived draft is hidden from lists and frees its consultation, so the
    card shows « Créer la facture », never a link to the archived draft, even when the
    archived draft is newer than the live invoice."""
    archived_only, both = _completed(doctor, 9), _completed(doctor, 10)
    Invoice.objects.create(
        patient=archived_only.patient,
        consultation=_consultation(archived_only),
        is_archived=True,
    )
    consultation = _consultation(both)
    live = Invoice.objects.create(patient=both.patient, consultation=consultation)
    Invoice.objects.create(patient=both.patient, consultation=consultation, is_archived=True)

    rows = _calendar(client_for(secretary))

    assert rows[str(archived_only.pk)]["invoice"] is None
    assert rows[str(both.pk)]["invoice"] == {
        "id": str(live.pk),
        "number": None,
        "status": "draft",
        "status_label": "Brouillon",
    }


def test_ef31_billing_fields_absent_for_responsable_and_admin(
    client_for: Client, manager: User, doctor: User
) -> None:
    """D-10: the Responsable's agenda rows carry nothing more; the administrator has neither
    the waiting room nor `billing.view` (§3.2). The fields are absent, not null."""
    appointment = _completed(doctor, 9)
    _consultation(appointment)

    row = _calendar(client_for(manager))[str(appointment.pk)]

    class Request:
        user = UserFactory.create(role=Role.ADMIN)

    data = CalendarAppointmentSerializer(appointment, context={"request": Request()}).data
    for body in (row, data):
        assert "invoice" not in body
        assert "consultation" not in body


def test_ef31_calendar_runs_a_constant_number_of_queries(
    client_for: Client, secretary: User, doctor: User, django_assert_max_num_queries
) -> None:
    for hour in range(8, 18):
        _consultation(_completed(doctor, hour))
    api = client_for(secretary)

    with django_assert_max_num_queries(6):
        _calendar(api)
