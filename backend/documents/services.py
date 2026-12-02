"""Medical attachments (EF-24): upload, archive, signed 5-minute download link, download.

Doctor only (§3.2: documents are part of the clinical record, RG-30). Uploads and archives
are audited as record changes with field names only (D-13); nothing is ever deleted (RG-27).
"""

from datetime import datetime
from typing import Any

from django.db import transaction
from django.db.models import QuerySet
from django.shortcuts import get_object_or_404

from audit.models import AuditAction, AuditResult
from audit.services import diff_changes, log, model_label
from common.errors import BusinessRuleError
from common.locking import StaleVersionError, update_with_version
from documents import links
from documents.files import CheckedFile
from documents.models import Document, DocumentStatus, DocumentType
from patients.models import Patient
from patients.services import ensure_editable

ALREADY_ARCHIVED = "Ce document est déjà archivé."
DOCUMENT_ARCHIVED = "Ce document est archivé : il ne peut plus être téléchargé."
TITLE_MAX = 150


def attachments(patient: Patient, *, include_archived: bool = False) -> QuerySet[Document]:
    queryset = (
        Document.objects.filter(patient=patient, type=DocumentType.ATTACHMENT)
        .defer("content")
        .select_related("author")
    )
    return queryset if include_archived else queryset.filter(status=DocumentStatus.ACTIVE)


def _locked_patient(patient_id: Any) -> Patient:
    """The patient row, locked; a merged or archived file is read only (EF-16, EF-17)."""
    current = (
        Patient.objects.select_for_update(of=("self",))
        .select_related("merged_into")
        .get(pk=patient_id)
    )
    ensure_editable(current)
    return current


def add_attachment(actor: Any, patient: Patient, file: CheckedFile, title: str = "") -> Document:
    title = (title.strip() or file.file_name.rsplit(".", 1)[0])[:TITLE_MAX]
    with transaction.atomic():
        current = _locked_patient(patient.pk)
        fields = {
            "type": DocumentType.ATTACHMENT,
            "title": title,
            "file_name": file.file_name,
            "media_type": file.media_type,
            "size": file.size,
            "sha256": file.sha256,
        }
        document = Document.objects.create(
            patient=current,
            content=file.content,
            author=actor,
            created_by=actor,
            updated_by=actor,
            **fields,
        )
        changes = diff_changes(model_label(document), {}, fields)
        log(actor, AuditAction.RECORD_UPDATE, document, AuditResult.SUCCESS, {"changes": changes})
    return document


def archive_document(actor: Any, document: Document, version: int) -> Document:
    """RG-27: hidden from the record, kept in the database and in the export."""
    with transaction.atomic():
        current = Document.objects.select_for_update().defer("content").get(pk=document.pk)
        if current.version != version:
            raise StaleVersionError(current)
        if current.status == DocumentStatus.ARCHIVED:
            raise BusinessRuleError("already_archived", ALREADY_ARCHIVED)
        _locked_patient(current.patient_id)
        return update_with_version(
            current,
            version,
            actor,
            audit_action=AuditAction.RECORD_UPDATE,
            status=DocumentStatus.ARCHIVED,
        )


def _ensure_active(document: Document) -> None:
    if document.status != DocumentStatus.ACTIVE:
        raise BusinessRuleError("document_archived", DOCUMENT_ARCHIVED)


def download_link(actor: Any, document: Document) -> tuple[str, datetime]:
    """Signed token (5 min) for this document and this user (EF-24)."""
    _ensure_active(document)
    return links.make_token(document.pk, actor.pk)


def open_download(actor: Any, document_id: Any, token: str) -> Document:
    """The document with its bytes, if the token is valid for this user (EF-24)."""
    links.check_token(token, document_id, actor.pk)
    document = get_object_or_404(Document, pk=document_id)
    _ensure_active(document)
    return document
