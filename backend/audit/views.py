"""Audit log API (EF-58, EF-59) and chatter feed (D-07, D-12, D-13).

The audit log is read-only through the API (EF-58): list + CSV export, nothing else.
"""

import csv
import json
from collections.abc import Iterator
from typing import Any, ClassVar, cast

from django.apps import apps
from django.db.models import QuerySet
from django.http import Http404, StreamingHttpResponse
from django.urls import URLPattern, path
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_view
from rest_framework import generics, status
from rest_framework.exceptions import ValidationError
from rest_framework.renderers import BaseRenderer, JSONRenderer
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import User
from audit import chatter
from audit.filters import AuditEventFilter
from audit.models import AuditAction, AuditEvent, AuditResult
from audit.serializers import (
    AuditEventSerializer,
    AuditFacetsSerializer,
    ChatterEntrySerializer,
    ChatterPageSerializer,
    ChatterQuerySerializer,
    InternalNoteCreateSerializer,
)
from audit.services import log
from common.permissions import HasAction
from common.schemas import ErrorSerializer

ERRORS = {
    400: ErrorSerializer,
    401: ErrorSerializer,
    403: ErrorSerializer,
}

FILTER_PARAMETERS = [
    OpenApiParameter("actor", OpenApiTypes.UUID, description="Utilisateur"),
    OpenApiParameter("action", OpenApiTypes.STR, enum=AuditAction.values),
    OpenApiParameter("resource_type", OpenApiTypes.STR),
    OpenApiParameter("resource_id", OpenApiTypes.STR),
    OpenApiParameter("result", OpenApiTypes.STR, enum=AuditResult.values),
    OpenApiParameter("date_from", OpenApiTypes.DATE, description="Premier jour inclus"),
    OpenApiParameter("date_to", OpenApiTypes.DATE, description="Dernier jour inclus"),
]

# Cells starting with these characters are formulas for spreadsheet software (CSV injection).
_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")

CSV_HEADER = [
    "Horodatage",
    "Utilisateur",
    "Rôle",
    "Action",
    "Type de ressource",
    "Identifiant de ressource",
    "Adresse IP",
    "Résultat",
    "Identifiant de requête",
    "Détails",
]


def _audit_queryset() -> QuerySet[AuditEvent]:
    return AuditEvent.objects.select_related("actor").order_by("-created_at", "-id")


class AuditEventListView(generics.ListAPIView[AuditEvent]):
    """EF-59: the audit log, newest first, 25 per page."""

    permission_classes = [HasAction("audit.view")]
    serializer_class = AuditEventSerializer
    filterset_class = AuditEventFilter

    def get_queryset(self) -> QuerySet[AuditEvent]:
        return _audit_queryset()

    @extend_schema(
        operation_id="audit_events_list",
        summary="Journal d’audit",
        responses={200: AuditEventSerializer(many=True), **ERRORS},
    )
    def get(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        return super().get(request, *args, **kwargs)


# Resource types that are not a model (`log(..., resource_type=...)`).
RESOURCE_LABELS = {
    "cash_closing": "Clôture de caisse",
    "dashboard": "Tableau de bord",
}


def resource_label(value: str) -> str:
    """French label of a logged resource type: the model's verbose name, else the raw value."""
    if value in RESOURCE_LABELS:
        return RESOURCE_LABELS[value]
    try:
        model = apps.get_model(value)
    except (LookupError, ValueError):
        return value
    return str(model._meta.verbose_name).capitalize()


class AuditFacetsView(APIView):
    """EF-59: the choices of the « Utilisateur » and « Ressource » filters. The Responsable
    cannot list the accounts (`accounts.manage`), so the log offers them here, without
    anything but the name and the roles."""

    permission_classes = [HasAction("audit.view")]

    @extend_schema(
        operation_id="audit_facets",
        summary="Choix des filtres du journal d’audit",
        responses={200: AuditFacetsSerializer, **ERRORS},
    )
    def get(self, request: Request) -> Response:
        actors = [
            {
                "id": user.pk,
                "name": user.get_full_name() or user.email,
                "roles": user.roles,
                "is_active": user.is_active,
            }
            for user in User.objects.order_by("last_name", "first_name", "email")
        ]
        values = (
            AuditEvent.objects.exclude(resource_type="")
            .values_list("resource_type", flat=True)
            .order_by()
            .distinct()
        )
        resource_types = sorted(
            ({"value": value, "label": resource_label(value)} for value in values),
            key=lambda row: row["label"].casefold(),
        )
        return Response(
            AuditFacetsSerializer({"actors": actors, "resource_types": resource_types}).data
        )


class CSVRenderer(BaseRenderer):
    """Lets clients ask for `text/csv`; the CSV body itself is streamed by the view."""

    media_type = "text/csv"
    format = "csv"
    charset = "utf-8"

    def render(
        self, data: Any, accepted_media_type: Any = None, renderer_context: Any = None
    ) -> Any:
        return json.dumps(data, ensure_ascii=False).encode("utf-8")


class _Echo:
    def write(self, value: str) -> str:
        return value


def safe_cell(value: Any) -> str:
    text = "" if value is None else str(value)
    return f"'{text}" if text.startswith(_FORMULA_PREFIXES) else text


def _csv_row(event: AuditEvent) -> list[str]:
    actor = event.actor
    return [
        safe_cell(f"{timezone.localtime(event.created_at):%d/%m/%Y %H:%M:%S}"),
        safe_cell(actor.get_full_name() or actor.email if actor else ""),
        safe_cell(event.actor_role),
        safe_cell(event.get_action_display()),
        safe_cell(event.resource_type),
        safe_cell(event.resource_id),
        safe_cell(event.ip),
        safe_cell(event.get_result_display()),
        safe_cell(event.request_id),
        safe_cell(json.dumps(event.details, ensure_ascii=False, sort_keys=True)),
    ]


def _csv_lines(queryset: QuerySet[AuditEvent]) -> Iterator[str]:
    writer = csv.writer(_Echo(), delimiter=";")
    yield "﻿"  # BOM: accents open correctly in spreadsheet software
    yield writer.writerow(CSV_HEADER)
    for event in queryset.iterator(chunk_size=2000):
        yield writer.writerow(_csv_row(event))


class AuditEventExportView(APIView):
    """EF-59: CSV export of the filtered audit log. The export itself is audited (EF-57)."""

    permission_classes = [HasAction("audit.view")]
    renderer_classes = [JSONRenderer, CSVRenderer]

    @extend_schema(
        operation_id="audit_events_export",
        summary="Exporter le journal d’audit (CSV)",
        parameters=FILTER_PARAMETERS,
        responses={(200, "text/csv"): OpenApiTypes.STR, **ERRORS},
    )
    def get(self, request: Request) -> StreamingHttpResponse:
        filterset = AuditEventFilter(request.query_params, queryset=_audit_queryset())
        if not filterset.is_valid():
            raise ValidationError(filterset.errors)
        filters = {
            name: str(value)
            for name, value in filterset.form.cleaned_data.items()
            if value not in (None, "")
        }
        log(
            request.user,
            AuditAction.DATA_EXPORT,
            None,
            AuditResult.SUCCESS,
            {"format": "csv", "filters": filters},
            resource_type="audit.auditevent",
        )
        stamp = timezone.localtime().strftime("%Y%m%d-%H%M%S")
        response = StreamingHttpResponse(
            _csv_lines(filterset.qs), content_type="text/csv; charset=utf-8"
        )
        response["Content-Disposition"] = f'attachment; filename="journal-audit-{stamp}.csv"'
        return response


class ChatterView(APIView):
    """Tracked changes and internal notes of one record, newest first. No attachments (D-07).

    Not routed as such: `chatter_route()` builds one subclass per model, which declares its
    matrix actions like any other view (`permission_actions`).
    """

    target: ClassVar[chatter.ChatterTarget]
    permission_actions: ClassVar[dict[str, str]] = {}

    def _check_object(self, request: Request, object_id: Any) -> None:
        obj = self.target.model._base_manager.filter(pk=object_id).first()
        if obj is None:
            raise Http404
        self.check_object_permissions(request, obj)

    def get(self, request: Request, object_id: Any) -> Response:
        self._check_object(request, object_id)
        query = ChatterQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        page = chatter.feed(
            self.target, object_id, request.user, query.validated_data.get("cursor")
        )
        return Response(ChatterPageSerializer(page).data)

    def post(self, request: Request, object_id: Any) -> Response:
        self._check_object(request, object_id)
        body = InternalNoteCreateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        author = cast(User, request.user)
        note = chatter.add_note(self.target, object_id, author, body.validated_data["text"])
        return Response(
            ChatterEntrySerializer(chatter.note_entry(note)).data, status=status.HTTP_201_CREATED
        )


def chatter_route(slug: str, model_label: str, *, view: str, note: str) -> URLPattern:
    """`GET/POST /api/chatter/<slug>/<uuid>` for one model: read with `view`, note with `note`."""
    target = chatter.ChatterTarget(slug, model_label.lower(), view, note)
    name = "".join(part.capitalize() for part in slug.split("-"))
    view_class: type[ChatterView] = type(
        f"{name}ChatterView",
        (ChatterView,),
        {"target": target, "permission_actions": {"get": view, "post": note}},
    )
    view_class = extend_schema_view(
        get=extend_schema(
            operation_id=f"chatter_{slug.replace('-', '_')}_feed",
            summary="Fil du chatter (modifications suivies et notes internes)",
            parameters=[ChatterQuerySerializer],
            responses={200: ChatterPageSerializer, 404: ErrorSerializer, **ERRORS},
        ),
        post=extend_schema(
            operation_id=f"chatter_{slug.replace('-', '_')}_add_note",
            summary="Ajouter une note interne (administrative uniquement)",
            request=InternalNoteCreateSerializer,
            responses={201: ChatterEntrySerializer, 404: ErrorSerializer, **ERRORS},
        ),
    )(view_class)
    return path(
        f"api/chatter/{slug}/<uuid:object_id>", view_class.as_view(), name=f"chatter-{slug}"
    )
