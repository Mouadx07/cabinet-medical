"""Chronology (EF-22), vital-sign series (EF-23) and record export (D-15, EF-57)."""

import json
from collections.abc import Iterator
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import pytest
from rest_framework.test import APIClient

from accounts.models import User
from audit.models import AuditAction, AuditEvent
from documents.models import DocumentStatus
from documents.tests.factories import AttachmentFactory
from patients.models import Patient
from records import timeline
from records.tests.factories import AllergyFactory, AntecedentFactory, CurrentTreatmentFactory
from records.timeline import TimelineEntry, VitalsPoint

pytestmark = pytest.mark.django_db

T1 = datetime(2026, 4, 15, 9, 0, tzinfo=UTC)  # outside Ramadan: Casablanca is UTC+1
T2 = datetime(2026, 6, 1, 9, 0, tzinfo=UTC)
T3 = datetime(2026, 9, 1, 9, 0, tzinfo=UTC)

POINTS = [
    VitalsPoint(T3, weight=Decimal("80.50"), bmi=Decimal("26.30"), systolic=150, diastolic=95),
    VitalsPoint(T1, weight=Decimal("82.00"), glycemia=Decimal("1.10")),
    VitalsPoint(T2, systolic=135, diastolic=None, glycemia=Decimal("1.30")),
]


def consultation_entries(patient: Patient) -> Iterator[TimelineEntry]:
    yield TimelineEntry("consultation", "c-1", T1, "Consultation", "Angine")
    yield TimelineEntry("consultation", "c-2", T3, "Consultation", "Contrôle")


def vitals_entries(patient: Patient) -> Iterator[TimelineEntry]:
    yield TimelineEntry("vitals", "v-1", T2, "Constantes", "TA 135")


def vitals_points(patient: Patient) -> list[VitalsPoint]:
    return POINTS


@pytest.fixture
def consultation_sources(monkeypatch: pytest.MonkeyPatch) -> None:
    """Stand-ins for the sources T-30 will add (`consultations.timeline`)."""
    here = __name__
    monkeypatch.setitem(timeline.TIMELINE_SOURCES, "consultation", f"{here}.consultation_entries")
    monkeypatch.setitem(timeline.TIMELINE_SOURCES, "vitals", f"{here}.vitals_entries")
    monkeypatch.setattr(timeline, "VITALS_SOURCE", f"{here}.vitals_points")


# --- EF-22 chronology -----------------------------------------------------------------------


@pytest.mark.usefixtures("consultation_sources")
def test_ef22_timeline_newest_first_and_type_filter(
    doctor_client: APIClient, patient: Patient
) -> None:
    document = AttachmentFactory.create(patient=patient, title="Radio thorax")
    AttachmentFactory.create(patient=patient, status=DocumentStatus.ARCHIVED)
    type(document).objects.filter(pk=document.pk).update(
        created_at=datetime(2026, 7, 1, 9, 0, tzinfo=UTC)
    )
    url = f"/api/patients/{patient.pk}/timeline"

    everything = doctor_client.get(url)
    documents = doctor_client.get(f"{url}?type=document")
    consultations = doctor_client.get(f"{url}?type=consultation")

    assert everything.status_code == 200
    assert [(e["kind"], e["id"]) for e in everything.data["results"]] == [
        ("consultation", "c-2"),
        ("document", str(document.pk)),
        ("vitals", "v-1"),
        ("consultation", "c-1"),
    ]
    assert everything.data["count"] == 4
    assert [e["title"] for e in documents.data["results"]] == ["Radio thorax"]
    assert [e["id"] for e in consultations.data["results"]] == ["c-2", "c-1"]


def test_ef22_timeline_rejects_an_unknown_type(doctor_client: APIClient, patient: Patient) -> None:
    response = doctor_client.get(f"/api/patients/{patient.pk}/timeline?type=facture")

    assert response.status_code == 400
    assert "type" in response.data["fields"]


def test_ef22_sources_of_later_tasks_give_nothing_until_they_exist(
    patient: Patient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Every source exists since T-30: stand in a module that is not built yet.
    missing = "records.tests.not_built_yet"
    monkeypatch.setitem(timeline.TIMELINE_SOURCES, "consultation", f"{missing}.entries")
    monkeypatch.setitem(timeline.TIMELINE_SOURCES, "vitals", f"{missing}.vitals_entries")
    AttachmentFactory.create(patient=patient)

    assert timeline.load_source(f"{missing}.entries") is None
    assert [entry.kind for entry in timeline.timeline(patient)] == ["document"]


def test_ef22_a_broken_source_module_is_not_hidden() -> None:
    # A source module that exists but fails to import is an error, not "not built yet".
    with pytest.raises(ModuleNotFoundError):
        timeline.load_source("records.tests.broken_source.entries")
    assert timeline.load_source("records.tests.no_such_module.entries") is None
    assert timeline.load_source("records.timeline.timeline") is timeline.timeline


# --- EF-23 vitals ---------------------------------------------------------------------------


@pytest.mark.usefixtures("consultation_sources")
def test_ef23_vitals_series_shape(doctor_client: APIClient, patient: Patient) -> None:
    response = doctor_client.get(f"/api/patients/{patient.pk}/vitals")

    assert response.status_code == 200
    data = json.loads(json.dumps(response.data))
    assert data == {
        "weight": [
            {"date": "2026-04-15T10:00:00+01:00", "value": "82.00"},
            {"date": "2026-09-01T10:00:00+01:00", "value": "80.50"},
        ],
        "bmi": [{"date": "2026-09-01T10:00:00+01:00", "value": "26.30"}],
        "blood_pressure": [{"date": "2026-09-01T10:00:00+01:00", "systolic": 150, "diastolic": 95}],
        "glycemia": [
            {"date": "2026-04-15T10:00:00+01:00", "value": "1.10"},
            {"date": "2026-06-01T10:00:00+01:00", "value": "1.30"},
        ],
    }


@pytest.mark.usefixtures("consultation_sources")
def test_ef23_vitals_since_a_date(doctor_client: APIClient, patient: Patient) -> None:
    response = doctor_client.get(f"/api/patients/{patient.pk}/vitals?since=2026-05-01")

    assert [p["value"] for p in response.data["weight"]] == ["80.50"]
    assert [p["value"] for p in response.data["glycemia"]] == ["1.30"]


def test_ef23_since_uses_the_local_day(patient: Patient, monkeypatch: pytest.MonkeyPatch) -> None:
    # 23:30 UTC on 30 June is 00:30 on 1 July in Casablanca (UTC+1): it belongs to 1 July.
    late = VitalsPoint(datetime(2026, 6, 30, 23, 30, tzinfo=UTC), weight=Decimal("70.00"))
    monkeypatch.setattr(timeline, "load_source", lambda path: lambda patient: [late])

    series = timeline.vitals_series(patient, since=date(2026, 7, 1))

    assert [point["value"] for point in series["weight"]] == [Decimal("70.00")]


def test_ef23_vitals_empty_without_consultations(
    doctor_client: APIClient, patient: Patient
) -> None:
    response = doctor_client.get(f"/api/patients/{patient.pk}/vitals")

    assert response.data == {"weight": [], "bmi": [], "blood_pressure": [], "glycemia": []}


def test_ef23_vitals_rejects_a_bad_date(doctor_client: APIClient, patient: Patient) -> None:
    response = doctor_client.get(f"/api/patients/{patient.pk}/vitals?since=hier")

    assert response.status_code == 400
    assert "since" in response.data["fields"]


# --- D-15 export ----------------------------------------------------------------------------


def _full_record(patient: Patient) -> dict[str, Any]:
    return {
        "allergy": AllergyFactory.create(patient=patient, substance="Arachide"),
        "archived": AntecedentFactory.create(patient=patient, label="Erreur", is_archived=True),
        "antecedent": AntecedentFactory.create(patient=patient, label="Asthme"),
        "treatment": CurrentTreatmentFactory.create(patient=patient, medication="Ventoline"),
        "document": AttachmentFactory.create(patient=patient, title="Spirométrie"),
    }


def test_d15_export_json_and_pdf_audited(
    doctor_client: APIClient, doctor: User, patient: Patient
) -> None:
    _full_record(patient)

    as_json = doctor_client.get(f"/api/patients/{patient.pk}/export")
    as_pdf = doctor_client.get(f"/api/patients/{patient.pk}/export/pdf")

    assert as_json.status_code == 200
    data = as_json.data
    assert data["patient"]["file_number"] == patient.file_number
    assert [a["substance"] for a in data["allergies"]] == ["Arachide"]
    assert sorted((a["label"], a["is_archived"]) for a in data["antecedents"]) == [
        ("Asthme", False),
        ("Erreur", True),
    ]
    assert [t["medication"] for t in data["treatments"]] == ["Ventoline"]
    assert [d["title"] for d in data["attachments"]] == ["Spirométrie"]
    assert [e["kind"] for e in data["timeline"]] == ["document"]
    assert set(data["vitals"]) == {"weight", "bmi", "blood_pressure", "glycemia"}
    assert "content" not in data["attachments"][0]

    assert as_pdf.status_code == 200
    assert as_pdf["Content-Type"] == "application/pdf"
    assert as_pdf.content.startswith(b"%PDF-")
    assert as_pdf["Content-Disposition"].startswith(
        f'attachment; filename="dossier-{patient.file_number}-'
    )
    assert as_pdf["Cache-Control"] == "no-store"

    events = AuditEvent.objects.filter(action=AuditAction.DATA_EXPORT).order_by("id")
    assert [(e.actor, e.resource_id, e.details) for e in events] == [
        (doctor, str(patient.pk), {"format": "json"}),
        (doctor, str(patient.pk), {"format": "pdf"}),
    ]


def test_d15_pdf_summary_shows_the_current_record(
    patient: Patient, doctor: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    from records import export

    _full_record(patient)
    rendered: list[str] = []

    def capture(html: str) -> bytes:
        rendered.append(html)
        return b"%PDF-"

    monkeypatch.setattr(export, "render_pdf", capture)

    export.export_pdf(doctor, patient)

    html = rendered[0]
    for shown in ("Arachide", "Asthme", "Ventoline", "Spirométrie", patient.file_number):
        assert shown in html
    assert "Erreur" not in html  # archived line
    assert f"{patient.birth_date:%d/%m/%Y}" in html


def test_d15_pdf_refuses_external_resources() -> None:
    from records import export

    with pytest.raises(ValueError, match="External resource refused"):
        export.no_fetcher().fetch("http://169.254.169.254/latest")

    pdf = export.render_pdf('<img src="http://example.test/x.png"><p>Texte</p>')
    assert pdf.startswith(b"%PDF-")


def test_d15_export_of_unknown_patient_returns_404(doctor_client: APIClient) -> None:
    missing = "00000000-0000-4000-8000-000000000000"

    assert doctor_client.get(f"/api/patients/{missing}/export").status_code == 404
    assert doctor_client.get(f"/api/patients/{missing}/export/pdf").status_code == 404
    assert not AuditEvent.objects.filter(action=AuditAction.DATA_EXPORT).exists()
