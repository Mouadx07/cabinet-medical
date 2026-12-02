"""Attachments in the patient chronology (EF-22). Read by `records.timeline`."""

from collections.abc import Iterator

from documents.services import attachments
from patients.models import Patient
from records.timeline import TimelineEntry


def document_entries(patient: Patient) -> Iterator[TimelineEntry]:
    for document in attachments(patient):
        yield TimelineEntry(
            kind="document",
            id=str(document.pk),
            date=document.created_at,
            title=document.title,
            detail=document.get_type_display(),
        )
