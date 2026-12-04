"""Document routes (no trailing slash, the coding conventions §5)."""

from django.urls import path

from documents.views import (
    ConsultationDocumentsView,
    DocumentArchiveView,
    DocumentDownloadLinkView,
    DocumentDownloadView,
    DocumentPdfView,
    PatientAttachmentsView,
)

urlpatterns = [
    path(
        "api/patients/<uuid:patient_id>/attachments",
        PatientAttachmentsView.as_view(),
        name="patient-attachments",
    ),
    path(
        "api/documents/<uuid:document_id>/download-link",
        DocumentDownloadLinkView.as_view(),
        name="document-download-link",
    ),
    path(
        "api/documents/<uuid:document_id>/download",
        DocumentDownloadView.as_view(),
        name="document-download",
    ),
    path(
        "api/documents/<uuid:document_id>/pdf",
        DocumentPdfView.as_view(),
        name="document-pdf",
    ),
    path(
        "api/consultations/<uuid:consultation_id>/documents",
        ConsultationDocumentsView.as_view(),
        name="consultation-documents",
    ),
    path(
        "api/documents/<uuid:document_id>/archive",
        DocumentArchiveView.as_view(),
        name="document-archive",
    ),
]
