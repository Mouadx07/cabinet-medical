"""Medical record API (M-04: EF-19 → EF-23, D-15). Doctor only (§3.2, RG-30).

GET   /api/patients/<id>/record                   current record; opening is audited (EF-57)
GET   /api/patients/<id>/antecedents|allergies|treatments   list (`include_archived=true`)
POST  /api/patients/<id>/antecedents|allergies|treatments   add a line
GET   /api/antecedents|allergies|treatments/<id>  one line
PATCH /api/antecedents|allergies|treatments/<id>  edit (version-checked, RG-26)
POST  /api/antecedents|allergies|treatments/<id>/archive    archive (RG-27, no DELETE)
GET   /api/patients/<id>/timeline                 chronology, newest first (EF-22)
GET   /api/patients/<id>/vitals                   vital-sign series (EF-23)
GET   /api/patients/<id>/export                   record export, JSON (D-15, audited)
GET   /api/patients/<id>/export/pdf               record export, PDF summary (D-15, audited)
"""

from dataclasses import dataclass
from typing import Any, ClassVar, cast

from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.urls import URLPattern, path
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_view
from rest_framework import generics, mixins, serializers, status
from rest_framework.renderers import JSONRenderer
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.serializers import VersionSerializer
from common.permissions import HasAction
from common.renderers import PDFRenderer
from common.schemas import ErrorSerializer, StaleVersionErrorSerializer
from patients.models import Patient
from records import export, services, timeline
from records.models import Allergy, Antecedent, CurrentTreatment
from records.serializers import (
    AllergySerializer,
    AntecedentSerializer,
    CurrentTreatmentSerializer,
    MedicalRecordSerializer,
    TimelineEntrySerializer,
    TimelineQuerySerializer,
    VitalsQuerySerializer,
    VitalsSeriesSerializer,
)

VIEW = "records.view_clinical"
EDIT = "records.edit_history"
EXPORT = "patients.export_record"

READ_ERRORS = {401: ErrorSerializer, 403: ErrorSerializer, 404: ErrorSerializer}
CREATE_ERRORS = {**READ_ERRORS, 400: ErrorSerializer}
WRITE_ERRORS = {**CREATE_ERRORS, 409: StaleVersionErrorSerializer}

INCLUDE_ARCHIVED = OpenApiParameter(
    "include_archived",
    OpenApiTypes.BOOL,
    description="Inclure les lignes archivées (RG-27).",
)


def _patient(patient_id: Any) -> Patient:
    return get_object_or_404(Patient, pk=patient_id)


# --- Record lists (EF-19 → EF-21) ---------------------------------------------------------


@dataclass(frozen=True)
class EntryKind:
    slug: str  # URL segment and operation-id prefix
    model: type[Antecedent] | type[Allergy] | type[CurrentTreatment]
    serializer: type[serializers.ModelSerializer]
    label: str  # French, for the OpenAPI summaries
    ref: str  # requirement ID


ENTRY_KINDS = [
    EntryKind("antecedents", Antecedent, AntecedentSerializer, "antécédent", "EF-19"),
    EntryKind("allergies", Allergy, AllergySerializer, "allergie", "EF-20"),
    EntryKind("treatments", CurrentTreatment, CurrentTreatmentSerializer, "traitement", "EF-21"),
]


class PatientEntriesView(mixins.ListModelMixin, generics.GenericAPIView[Any]):
    kind: ClassVar[EntryKind]
    filter_backends = ()  # 25 per page (D-05), like every list
    permission_actions: ClassVar[dict[str, str]] = {"get": VIEW, "post": EDIT}

    def get_queryset(self) -> Any:
        params = self.request.query_params
        include = params.get("include_archived", "").lower() in ("true", "1")
        patient = _patient(self.kwargs["patient_id"])
        return services.entries(patient, self.kind.model, include_archived=include)

    def get(self, request: Request, patient_id: Any) -> Response:
        return self.list(request)

    def post(self, request: Request, patient_id: Any) -> Response:
        patient = _patient(patient_id)
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        data.pop("version", None)
        entry = services.add_entry(request.user, patient, self.kind.model, **data)
        return Response(self.get_serializer(entry).data, status=status.HTTP_201_CREATED)


class EntryDetailView(generics.GenericAPIView[Any]):
    kind: ClassVar[EntryKind]
    permission_actions: ClassVar[dict[str, str]] = {"get": VIEW, "patch": EDIT}

    def get_queryset(self) -> Any:
        return self.kind.model.objects.all()

    def get(self, request: Request, pk: Any) -> Response:
        return Response(self.get_serializer(self.get_object()).data)

    def patch(self, request: Request, pk: Any) -> Response:
        entry = self.get_object()
        serializer = self.get_serializer(entry, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        version = data.pop("version")
        updated = services.update_entry(request.user, entry, version, **data)
        return Response(self.get_serializer(updated).data)


class EntryArchiveView(generics.GenericAPIView[Any]):
    kind: ClassVar[EntryKind]
    permission_actions: ClassVar[dict[str, str]] = {"post": EDIT}

    def get_queryset(self) -> Any:
        return self.kind.model.objects.all()

    def post(self, request: Request, pk: Any) -> Response:
        entry = self.get_object()
        body = VersionSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        archived = services.archive_entry(request.user, entry, body.validated_data["version"])
        return Response(self.get_serializer(archived).data)


def entry_routes(kind: EntryKind) -> list[URLPattern]:
    """The five routes of one record list, with their own OpenAPI operation ids."""
    attrs: dict[str, Any] = {"kind": kind, "serializer_class": kind.serializer}
    op, label, ref, item = kind.slug, kind.label, kind.ref, kind.serializer
    entries_view = extend_schema_view(
        get=extend_schema(
            operation_id=f"{op}_list",
            summary=f"Lister les lignes « {label} » d’un patient ({ref})",
            parameters=[INCLUDE_ARCHIVED],
            responses={200: item(many=True), **READ_ERRORS},
        ),
        post=extend_schema(
            operation_id=f"{op}_create",
            summary=f"Ajouter une ligne « {label} » ({ref})",
            description="Refusé sur une fiche archivée ou fusionnée. Audité sans contenu (D-13).",
            request=item,
            responses={201: item, **CREATE_ERRORS},
        ),
    )(
        cast(
            type[PatientEntriesView],
            type(f"{op.capitalize()}ListView", (PatientEntriesView,), attrs),
        )
    )
    detail_view = extend_schema_view(
        get=extend_schema(
            operation_id=f"{op}_retrieve",
            summary=f"Consulter une ligne « {label} »",
            responses={200: item, **READ_ERRORS},
        ),
        patch=extend_schema(
            operation_id=f"{op}_partial_update",
            summary=f"Modifier une ligne « {label} »",
            description="`version` obligatoire (RG-26). Une ligne archivée n’est plus modifiable.",
            request=item,
            responses={200: item, **WRITE_ERRORS},
        ),
    )(cast(type[EntryDetailView], type(f"{op.capitalize()}DetailView", (EntryDetailView,), attrs)))
    archive_view = extend_schema_view(
        post=extend_schema(
            operation_id=f"{op}_archive",
            summary=f"Archiver une ligne « {label} » (RG-27)",
            description="Aucune suppression : la ligne reste dans l’export du dossier.",
            request=VersionSerializer,
            responses={200: item, **WRITE_ERRORS},
        ),
    )(
        cast(
            type[EntryArchiveView],
            type(f"{op.capitalize()}ArchiveView", (EntryArchiveView,), attrs),
        )
    )
    return [
        path(f"api/patients/<uuid:patient_id>/{op}", entries_view.as_view(), name=f"{op}-list"),
        path(f"api/{op}/<uuid:pk>", detail_view.as_view(), name=f"{op}-detail"),
        path(f"api/{op}/<uuid:pk>/archive", archive_view.as_view(), name=f"{op}-archive"),
    ]


# --- Record, chronology, vitals ----------------------------------------------------------


class PatientRecordView(APIView):
    permission_classes = [HasAction(VIEW)]

    @extend_schema(
        operation_id="patients_record",
        summary="Ouvrir le dossier médical d’un patient (EF-19 → EF-21)",
        description=(
            "Allergies, antécédents par type et traitements en cours (lignes actives). "
            "L’ouverture est journalisée (EF-57), sans contenu clinique."
        ),
        responses={200: MedicalRecordSerializer, **READ_ERRORS},
    )
    def get(self, request: Request, patient_id: Any) -> Response:
        record = services.open_record(request.user, _patient(patient_id))
        return Response(MedicalRecordSerializer(record, context={"request": request}).data)


class PatientTimelineView(generics.ListAPIView[Any]):
    permission_classes = [HasAction(VIEW)]
    serializer_class = TimelineEntrySerializer
    filter_backends = ()

    def get_queryset(self) -> Any:
        query = TimelineQuerySerializer(data=self.request.query_params)
        query.is_valid(raise_exception=True)
        kind = query.validated_data.get("type")
        return timeline.timeline(_patient(self.kwargs["patient_id"]), [kind] if kind else None)

    @extend_schema(
        operation_id="patients_timeline",
        summary="Chronologie du dossier (EF-22)",
        description="Consultations, documents et constantes, du plus récent au plus ancien.",
        parameters=[TimelineQuerySerializer],
        responses={200: TimelineEntrySerializer(many=True), **CREATE_ERRORS},
    )
    def get(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        return super().get(request, *args, **kwargs)


class PatientVitalsView(APIView):
    permission_classes = [HasAction(VIEW)]

    @extend_schema(
        operation_id="patients_vitals",
        summary="Courbes des constantes (EF-23)",
        description="Poids, IMC, tension et glycémie dans le temps, de la plus ancienne mesure.",
        parameters=[VitalsQuerySerializer],
        responses={200: VitalsSeriesSerializer, **CREATE_ERRORS},
    )
    def get(self, request: Request, patient_id: Any) -> Response:
        query = VitalsQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        series = timeline.vitals_series(_patient(patient_id), query.validated_data.get("since"))
        return Response(VitalsSeriesSerializer(series).data)


# --- Export (D-15, loi 09-08) -------------------------------------------------------------


class PatientExportView(APIView):
    permission_classes = [HasAction(EXPORT)]

    @extend_schema(
        operation_id="patients_export_record",
        summary="Exporter le dossier d’un patient en JSON (D-15)",
        description="Dossier complet, lignes archivées incluses. Export journalisé (EF-57).",
        responses={200: export.RecordExportSerializer, **READ_ERRORS},
    )
    def get(self, request: Request, patient_id: Any) -> Response:
        data = export.export_json(request.user, _patient(patient_id), {"request": request})
        return Response(data)


class PatientExportPdfView(APIView):
    permission_classes = [HasAction(EXPORT)]
    renderer_classes = [JSONRenderer, PDFRenderer]

    @extend_schema(
        operation_id="patients_export_record_pdf",
        summary="Exporter le résumé du dossier en PDF (D-15)",
        description="Résumé imprimable du dossier en cours. Export journalisé (EF-57).",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, **READ_ERRORS},
    )
    def get(self, request: Request, patient_id: Any) -> HttpResponse:
        patient = _patient(patient_id)
        pdf = export.export_pdf(request.user, patient)
        stamp = timezone.localtime().strftime("%Y%m%d")
        response = HttpResponse(pdf, content_type="application/pdf")
        response["Content-Disposition"] = (
            f'attachment; filename="dossier-{patient.file_number}-{stamp}.pdf"'
        )
        response["Cache-Control"] = "no-store"
        return response
