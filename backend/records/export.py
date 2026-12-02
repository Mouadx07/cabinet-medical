"""Export of a patient's record — right of access, loi 09-08 (D-15): JSON and PDF summary.

Doctor only (`patients.export_record`). Each export is audited (EF-57 « export ») with its
format only, never content. The JSON holds everything, archived lines included (flagged);
the PDF summary prints the current record. Attachments are listed (metadata), not embedded.
"""

from typing import Any

from django.template.loader import render_to_string
from django.utils import timezone
from rest_framework import serializers

from audit.models import AuditAction, AuditResult
from audit.services import log
from documents.serializers import DocumentSerializer
from documents.services import attachments
from patients.models import Patient
from patients.serializers import PatientSerializer
from records import timeline
from records.models import Allergy, Antecedent, CurrentTreatment
from records.serializers import (
    AllergySerializer,
    AntecedentSerializer,
    CurrentTreatmentSerializer,
    TimelineEntrySerializer,
    VitalsSeriesSerializer,
)
from records.services import entries


class RecordExportSerializer(serializers.Serializer):
    exported_at = serializers.DateTimeField(read_only=True)
    patient = PatientSerializer(read_only=True)
    allergies = AllergySerializer(many=True, read_only=True)
    antecedents = AntecedentSerializer(many=True, read_only=True)
    treatments = CurrentTreatmentSerializer(many=True, read_only=True)
    attachments = DocumentSerializer(many=True, read_only=True)
    timeline = TimelineEntrySerializer(many=True, read_only=True)
    vitals = VitalsSeriesSerializer(read_only=True)


def _record(patient: Patient) -> dict[str, Any]:
    return {
        "exported_at": timezone.now(),
        "patient": patient,
        "allergies": list(entries(patient, Allergy, include_archived=True)),
        "antecedents": list(entries(patient, Antecedent, include_archived=True)),
        "treatments": list(entries(patient, CurrentTreatment, include_archived=True)),
        "attachments": list(attachments(patient, include_archived=True)),
        "timeline": timeline.timeline(patient),
        "vitals": timeline.vitals_series(patient),
    }


def _audit(actor: Any, patient: Patient, export_format: str) -> None:
    log(actor, AuditAction.DATA_EXPORT, patient, AuditResult.SUCCESS, {"format": export_format})


def export_json(actor: Any, patient: Patient, context: dict[str, Any]) -> dict[str, Any]:
    data: dict[str, Any] = RecordExportSerializer(_record(patient), context=context).data
    _audit(actor, patient, "json")
    return data


def no_fetcher() -> Any:
    """A WeasyPrint URL fetcher that fetches nothing: the summary is self-contained (no SSRF)."""
    from weasyprint.urls import URLFetcher  # imported on use: needs Pango (see README)

    class NoFetcher(URLFetcher):
        def fetch(self, url: str, headers: Any = None) -> Any:
            raise ValueError(f"External resource refused: {url}")

    return NoFetcher()


def render_pdf(html: str) -> bytes:
    from weasyprint import HTML

    pdf: bytes = HTML(string=html, url_fetcher=no_fetcher()).write_pdf()
    return pdf


def export_pdf(actor: Any, patient: Patient) -> bytes:
    record = _record(patient)
    record["active_allergies"] = [a for a in record["allergies"] if not a.is_archived]
    record["active_antecedents"] = [a for a in record["antecedents"] if not a.is_archived]
    record["active_treatments"] = [t for t in record["treatments"] if not t.is_archived]
    record["active_attachments"] = [d for d in record["attachments"] if d.status == "active"]
    record["exported_by"] = actor.get_full_name() or actor.email
    pdf = render_pdf(render_to_string("records/record_summary.html", record))
    _audit(actor, patient, "pdf")
    return pdf
