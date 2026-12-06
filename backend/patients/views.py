"""Patient API (EF-12 → EF-18, RG-05 → RG-07, RG-26, RG-27, RG-30). Médecin and Secrétaire (§3.2).

GET   /api/patients                      list, search, filters, sort (EF-14, EF-15, EF-17)
POST  /api/patients                      create (EF-12, RG-05, RG-07)
POST  /api/patients/duplicate-check      files close to an identity (EF-13)
GET   /api/patients/<id>                 one file (EF-18)
PATCH /api/patients/<id>                 administrative fields (version-checked)
POST  /api/patients/<id>/archive         archive (EF-17, RG-27)
POST  /api/patients/<id>/restore         restore (EF-17)
POST  /api/patients/<id>/merge           absorb a duplicate into this file (EF-16)
GET   /api/patients/<id>/counts          smart-button counts (EF-18)

No DELETE: nothing is ever physically deleted (RG-27).
"""

from typing import Any, ClassVar

from django.db.models import QuerySet
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.request import Request
from rest_framework.response import Response

from accounts.serializers import VersionSerializer
from common.schemas import ErrorSerializer, StaleVersionErrorSerializer
from patients import services
from patients.filters import PatientFilter
from patients.models import Patient
from patients.relations import counts_for, with_balance_due, with_next_appointment
from patients.serializers import (
    DuplicateCheckResultSerializer,
    DuplicateCheckSerializer,
    MergeSerializer,
    PatientCountsSerializer,
    PatientCreateSerializer,
    PatientSerializer,
    PatientUpdateSerializer,
)

READ_ERRORS = {401: ErrorSerializer, 403: ErrorSerializer}
OBJECT_ERRORS = {**READ_ERRORS, 404: ErrorSerializer}
WRITE_ERRORS = {**OBJECT_ERRORS, 400: ErrorSerializer, 409: StaleVersionErrorSerializer}

VIEW = "patients.view"
MANAGE = "patients.manage"
MERGE = "patients.merge"


@extend_schema_view(
    list=extend_schema(
        operation_id="patients_list",
        summary="Lister et rechercher les patients (EF-14, EF-15)",
        description=(
            "25 fiches par page. Recherche sans accents ni casse sur le nom, le prénom, le "
            "téléphone, la CIN et le n° de dossier. Les fiches archivées sont masquées sauf "
            "avec `status=archived` (EF-17)."
        ),
        responses={200: PatientSerializer(many=True), **READ_ERRORS},
    ),
    retrieve=extend_schema(
        operation_id="patients_retrieve",
        summary="Consulter une fiche patient (EF-18)",
        responses={200: PatientSerializer, **OBJECT_ERRORS},
    ),
)
class PatientViewSet(
    mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet[Patient]
):
    serializer_class = PatientSerializer
    filterset_class = PatientFilter
    permission_actions: ClassVar[dict[str, str]] = {
        "list": VIEW,
        "retrieve": VIEW,
        "counts": VIEW,
        "duplicate_check": VIEW,
        "create": MANAGE,
        "partial_update": MANAGE,
        "archive": MANAGE,
        "restore": MANAGE,
        "merge": MERGE,
    }

    def get_queryset(self) -> QuerySet[Patient]:
        return with_balance_due(
            with_next_appointment(Patient.objects.select_related("merged_into"))
        )

    def paginate_queryset(self, queryset: Any) -> list[Any] | None:
        """ENF-11 (T-58): the page is cut on the ids alone (an index scan in the list order),
        then only its 25 rows are read with their annotations (next appointment, balance
        due). Cut on the annotated rows, every row skipped by the offset ran both subqueries:
        page 300 of 10 000 files took 0.3 s."""
        ids = super().paginate_queryset(queryset.values_list("pk", flat=True))
        if ids is None:
            return None
        rows = queryset.in_bulk(ids)
        return [rows[pk] for pk in ids]

    def filter_queryset(self, queryset: Any) -> Any:
        # The list filters (active by default, EF-17) never hide a file opened by its id:
        # archived and merged files stay readable, restorable and redirectable.
        return super().filter_queryset(queryset) if self.action == "list" else queryset

    def _payload(self, serializer_class: Any, **kwargs: Any) -> dict[str, Any]:
        serializer = serializer_class(
            data=self.request.data, context=self.get_serializer_context(), **kwargs
        )
        serializer.is_valid(raise_exception=True)
        return dict(serializer.validated_data)

    def _respond(self, patient: Patient, code: int = status.HTTP_200_OK) -> Response:
        return Response(self.get_serializer(patient).data, status=code)

    @extend_schema(
        operation_id="patients_create",
        summary="Créer une fiche patient (EF-12)",
        description=(
            "Une CIN déjà enregistrée bloque la création (RG-05). Si des fiches de même nom, "
            "prénom et date de naissance existent, la création est refusée "
            "(`duplicate_suspected`, avec `candidates`) tant que `duplicate_justification` "
            "n’est pas renseignée ; la justification est auditée. Le n° de dossier "
            "P-AAAA-NNNNN est attribué ici et ne change jamais (RG-07)."
        ),
        request=PatientCreateSerializer,
        responses={201: PatientSerializer, **READ_ERRORS, 400: ErrorSerializer},
    )
    def create(self, request: Request) -> Response:
        data = self._payload(PatientCreateSerializer)
        patient = services.create_patient(request.user, **data)
        return self._respond(patient, status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="patients_partial_update",
        summary="Modifier une fiche patient",
        description="Refusé pour une fiche archivée ou fusionnée. `version` obligatoire (RG-26).",
        request=PatientUpdateSerializer,
        responses={200: PatientSerializer, **WRITE_ERRORS},
    )
    def partial_update(self, request: Request, pk: Any = None) -> Response:
        patient = self.get_object()
        data = self._payload(PatientUpdateSerializer, partial=True)
        version = data.pop("version")
        return self._respond(services.update_patient(request.user, patient, version, **data))

    @extend_schema(
        operation_id="patients_duplicate_check",
        summary="Rechercher les doublons possibles (EF-13)",
        description=(
            "Même CIN, ou même nom + prénom + date de naissance sans accents ni casse (RG-05). "
            "Les données sont envoyées dans le corps, jamais dans l’URL."
        ),
        request=DuplicateCheckSerializer,
        responses={200: DuplicateCheckResultSerializer, **READ_ERRORS, 400: ErrorSerializer},
    )
    @action(detail=False, methods=["post"], url_path="duplicate-check")
    def duplicate_check(self, request: Request) -> Response:
        data = self._payload(DuplicateCheckSerializer)
        exclude_id = data.pop("exclude", None)
        exclude = Patient.objects.filter(pk=exclude_id).first() if exclude_id else None
        candidates = services.find_duplicates(exclude=exclude, **data)
        return Response(
            DuplicateCheckResultSerializer(
                {"candidates": candidates}, context=self.get_serializer_context()
            ).data
        )

    @extend_schema(
        operation_id="patients_archive",
        summary="Archiver une fiche (EF-17)",
        description=(
            "Aucune suppression (RG-27) : la fiche est masquée de la recherche, restaurable."
        ),
        request=VersionSerializer,
        responses={200: PatientSerializer, **WRITE_ERRORS},
    )
    @action(detail=True, methods=["post"])
    def archive(self, request: Request, pk: Any = None) -> Response:
        patient = self.get_object()
        version = self._payload(VersionSerializer)["version"]
        return self._respond(services.archive_patient(request.user, patient, version))

    @extend_schema(
        operation_id="patients_restore",
        summary="Restaurer une fiche archivée (EF-17)",
        request=VersionSerializer,
        responses={200: PatientSerializer, **WRITE_ERRORS},
    )
    @action(detail=True, methods=["post"])
    def restore(self, request: Request, pk: Any = None) -> Response:
        patient = self.get_object()
        version = self._payload(VersionSerializer)["version"]
        return self._respond(services.restore_patient(request.user, patient, version))

    @extend_schema(
        operation_id="patients_merge",
        summary="Fusionner un doublon dans cette fiche (EF-16)",
        description=(
            "Rendez-vous, consultations, documents et factures de la fiche `source_id` passent sur "
            "cette fiche, en une transaction ; la fiche source est conservée, en lecture seule, "
            "marquée « fusionnée ». `confirm` doit valoir true. Audité sur les deux fiches."
        ),
        request=MergeSerializer,
        responses={200: PatientSerializer, **WRITE_ERRORS},
    )
    @action(detail=True, methods=["post"])
    def merge(self, request: Request, pk: Any = None) -> Response:
        target = self.get_object()
        data = self._payload(MergeSerializer)
        source = get_object_or_404(Patient, pk=data["source_id"])
        merged = services.merge_patients(
            request.user,
            target,
            source,
            target_version=data["version"],
            source_version=data["source_version"],
            confirm=data["confirm"],
        )
        return self._respond(merged)

    @extend_schema(
        operation_id="patients_counts",
        summary="Compteurs des boutons intelligents (EF-18)",
        description=(
            "Rendez-vous, consultations, documents et factures du patient. Les compteurs "
            "cliniques (consultations, documents) sont absents pour la secrétaire (RG-30)."
        ),
        responses={200: PatientCountsSerializer, **OBJECT_ERRORS},
    )
    @action(detail=True, methods=["get"])
    def counts(self, request: Request, pk: Any = None) -> Response:
        patient = self.get_object()
        return Response(PatientCountsSerializer(counts_for(patient, request.user)).data)
