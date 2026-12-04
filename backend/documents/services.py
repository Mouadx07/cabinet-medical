"""Patient documents. Doctor only (§3.2: documents are part of the clinical record, RG-30).

- Medical attachments (EF-24): upload, archive, signed 5-minute download link, download.
  Uploads and archives are audited as record changes with field names only (D-13); nothing
  is ever deleted (RG-27).
- Generated documents (EF-42, EF-43, T-38): certificates and referral letters issued in a
  consultation by its doctor, numbered CRT-/LET-AAAA-NNNNN (D-53), their PDF frozen at issue
  (RG-16: never archived nor changed). Issuing is audited `document.issue` (EF-57
  « finalisation »), every print `document.print` (EF-43) — kind and number, never content.
"""

import hashlib
from datetime import date, datetime
from typing import Any

from django.db import transaction
from django.db.models import QuerySet
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone

from audit.models import AuditAction, AuditResult
from audit.services import diff_changes, log, model_label
from common.counters import next_value
from common.errors import BusinessRuleError
from common.locking import StaleVersionError, update_with_version
from common.permissions_matrix import require_author
from documents import links, pdf
from documents.files import CheckedFile
from documents.models import (
    GENERATED_TYPES,
    AttachmentMediaType,
    Document,
    DocumentStatus,
    DocumentType,
)
from patients.models import Patient
from patients.services import ensure_editable

ALREADY_ARCHIVED = "Ce document est déjà archivé."
NOT_ARCHIVABLE = (
    "Un certificat ou une lettre émis ne peut pas être archivé : il reste dans le dossier tel quel."
)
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
    """RG-27: hidden from the record, kept in the database and in the export. Attachments
    only: an issued certificate or letter is immutable (RG-16)."""
    with transaction.atomic():
        current = Document.objects.select_for_update().defer("content").get(pk=document.pk)
        if current.is_generated:
            raise BusinessRuleError("document_not_archivable", NOT_ARCHIVABLE)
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
    """Signed token (5 min) for this attachment and this user (EF-24). A generated document
    is printed through `print_document` only, so that every print is audited (EF-43)."""
    if document.is_generated:
        raise Http404
    _ensure_active(document)
    return links.make_token(document.pk, actor.pk)


def open_download(actor: Any, document_id: Any, token: str) -> Document:
    """The attachment with its bytes, if the token is valid for this user (EF-24)."""
    links.check_token(token, document_id, actor.pk)
    document = get_object_or_404(Document, pk=document_id, type=DocumentType.ATTACHMENT)
    _ensure_active(document)
    return document


# --- Generated documents (EF-42, EF-43) -----------------------------------------------------

NUMBER_PREFIX = {
    DocumentType.CERTIFICATE_APTITUDE: "CRT",
    DocumentType.CERTIFICATE_SICK_LEAVE: "CRT",
    DocumentType.REFERRAL_LETTER: "LET",
}


def generated_documents(consultation: Any) -> QuerySet[Document]:
    return (
        Document.objects.filter(consultation=consultation, type__in=GENERATED_TYPES)
        .defer("content")
        .select_related("author")
        .order_by("-created_at", "-id")
    )


def next_number(document_type: str, year: int) -> str:
    """CRT-AAAA-NNNNN (certificates) or LET-AAAA-NNNNN (letters), D-53: the yearly counter
    row stays locked until the caller's transaction ends (no gap, no duplicate)."""
    prefix = NUMBER_PREFIX[DocumentType(document_type)]
    return f"{prefix}-{year}-{next_value(f'document_{prefix.lower()}', year):05d}"


def issue_document(
    actor: Any,
    consultation: Any,
    document_type: str,
    *,
    purpose: str = "",
    recipient: str = "",
    body: str = "",
    leave_start: date | None = None,
    leave_days: int | None = None,
) -> Document:
    """Issue a certificate or a referral letter in `consultation`, by its doctor (§3.2
    « Auteur »). The document belongs to the consultation's patient (EF-43); its PDF is
    rendered now and stored, so the issued document never changes (RG-16)."""
    require_author(actor, "clinical_documents.finalize", consultation.doctor_id)
    document_type = DocumentType(document_type)
    if document_type not in GENERATED_TYPES:
        raise ValueError(f"Not a generated document type: {document_type}")
    with transaction.atomic():
        patient = _locked_patient(consultation.patient_id)
        now = timezone.now()
        number = next_number(document_type, timezone.localtime(now).year)
        document = Document(
            patient=patient,
            consultation=consultation,
            type=document_type,
            title=document_type.label,
            file_name=f"{number}.pdf",
            media_type=AttachmentMediaType.PDF,
            number=number,
            purpose=purpose.strip(),
            recipient=recipient.strip(),
            body=body.strip(),
            leave_start=leave_start,
            leave_days=leave_days,
            author=actor,
            created_by=actor,
            updated_by=actor,
        )
        content = pdf.generated_document_pdf(document, actor, now)
        document.content = content
        document.size = len(content)
        document.sha256 = hashlib.sha256(content).hexdigest()
        document.save()
        log(
            actor,
            AuditAction.DOCUMENT_ISSUE,
            document,
            AuditResult.SUCCESS,
            {
                "kind": document_type.value,
                "number": number,
                "consultation_id": str(consultation.pk),
            },
        )
    return document


def print_document(actor: Any, document_id: Any) -> Document:
    """A generated document with its frozen PDF; each print is audited (EF-43). An
    attachment is not printed here (404): it has its signed download link."""
    document = get_object_or_404(Document, pk=document_id, type__in=GENERATED_TYPES)
    log(
        actor,
        AuditAction.DOCUMENT_PRINT,
        document,
        AuditResult.SUCCESS,
        {"kind": document.type, "number": document.number},
    )
    return document
