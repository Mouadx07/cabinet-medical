"""Medical record routes (no trailing slash, the coding conventions §5)."""

from django.urls import path

from records.views import (
    ENTRY_KINDS,
    PatientExportPdfView,
    PatientExportView,
    PatientRecordView,
    PatientTimelineView,
    PatientVitalsView,
    entry_routes,
)

urlpatterns = [
    path(
        "api/patients/<uuid:patient_id>/record", PatientRecordView.as_view(), name="patient-record"
    ),
    path(
        "api/patients/<uuid:patient_id>/timeline",
        PatientTimelineView.as_view(),
        name="patient-timeline",
    ),
    path(
        "api/patients/<uuid:patient_id>/vitals", PatientVitalsView.as_view(), name="patient-vitals"
    ),
    path(
        "api/patients/<uuid:patient_id>/export", PatientExportView.as_view(), name="patient-export"
    ),
    path(
        "api/patients/<uuid:patient_id>/export/pdf",
        PatientExportPdfView.as_view(),
        name="patient-export-pdf",
    ),
    *[route for kind in ENTRY_KINDS for route in entry_routes(kind)],
]
