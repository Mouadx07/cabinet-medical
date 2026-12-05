"""Audit log routes (no trailing slash, the coding conventions §5).

Chatter routes live with their own app (`audit.views.chatter_route`).
"""

from django.urls import path

from audit.views import AuditEventExportView, AuditEventListView, AuditFacetsView

urlpatterns = [
    path("api/audit/events", AuditEventListView.as_view(), name="audit-events"),
    path("api/audit/facets", AuditFacetsView.as_view(), name="audit-facets"),
    path("api/audit/events/export", AuditEventExportView.as_view(), name="audit-events-export"),
]
