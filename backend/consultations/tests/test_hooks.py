"""Consultations feeding the chronology (EF-22), the vitals series (EF-23), the launcher card and
the systray bell (D-04, D-42)."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from consultations.models import ConsultationStatus
from consultations.tests.factories import ConsultationFactory
from dashboards import services as dashboards
from patients.models import Patient

pytestmark = pytest.mark.django_db

T1 = datetime(2026, 4, 15, 9, 0, tzinfo=UTC)  # Casablanca is UTC+1 outside Ramadan
T2 = datetime(2026, 6, 1, 9, 0, tzinfo=UTC)


def test_ef22_consultations_feed_timeline_and_vitals(
    doctor_client: APIClient, doctor: User, patient: Patient
) -> None:
    first = ConsultationFactory.create(
        patient=patient,
        doctor=doctor,
        date=T1,
        status=ConsultationStatus.FINALIZED,
        diagnosis="Angine",
        weight=Decimal("82.00"),
        height=Decimal("175.0"),
        bmi=Decimal("26.78"),
        systolic=150,
        diastolic=95,
    )
    second = ConsultationFactory.create(
        patient=patient, doctor=doctor, date=T2, visit_reason="Contrôle"
    )

    timeline = doctor_client.get(f"/api/patients/{patient.pk}/timeline").data["results"]
    vitals = doctor_client.get(f"/api/patients/{patient.pk}/vitals").data

    assert [(e["kind"], e["title"], e["detail"]) for e in timeline] == [
        ("consultation", "Consultation (brouillon)", "Contrôle"),
        # Same date: `records.timeline` orders ties by id, newest first.
        ("vitals", "Constantes", "TA 150/95 mmHg · Poids 82 kg · Taille 175 cm · IMC 26,78"),
        ("consultation", "Consultation", "Angine"),
    ]
    assert timeline[2]["id"] == str(first.pk)
    assert timeline[0]["id"] == str(second.pk)
    assert [p["value"] for p in vitals["weight"]] == ["82.00"]
    assert vitals["blood_pressure"] == [
        {"date": "2026-04-15T10:00:00+01:00", "systolic": 150, "diastolic": 95}
    ]
    assert vitals["glycemia"] == []


def test_d42_drafts_to_finalize_card(doctor: User, patient: Patient) -> None:
    assert dashboards.drafts_to_finalize_card(doctor).value == "0"
    ConsultationFactory.create(doctor=doctor, patient=patient, date=T1)
    ConsultationFactory.create(doctor=doctor, date=T2)
    ConsultationFactory.create(doctor=doctor, status=ConsultationStatus.FINALIZED)
    ConsultationFactory.create()  # another doctor's draft

    card = dashboards.drafts_to_finalize_card(doctor)

    assert card.value == "2"
    assert card.detail == "Consultation du 15/04 · Youssef Amrani"


def test_d04_stale_drafts_notice_counts_own_drafts_older_than_24h(doctor: User) -> None:
    old = ConsultationFactory.create(doctor=doctor)
    ConsultationFactory.create(doctor=doctor)  # created just now
    ConsultationFactory.create(doctor=doctor, status=ConsultationStatus.FINALIZED)
    type(old).objects.filter(pk=old.pk).update(created_at=timezone.now() - timedelta(hours=25))

    assert dashboards.stale_drafts_count(doctor) == 1
    assert dashboards.stale_drafts_count(UserFactory.create(role=Role.MEDECIN)) == 0
