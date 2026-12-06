"""Prescription API (M-07: EF-39, EF-40, EF-44, RG-17, RG-18). Doctor only (§3.2, RG-30).

GET   /api/prescriptions                    list, 25 per page (patient, consultation, doctor,
                                            status)
POST  /api/prescriptions                    new draft in a consultation (its doctor only),
                                            optionally from a favorite template
GET   /api/prescriptions/<id>               one prescription, its lines and allergy alerts
PATCH /api/prescriptions/<id>               replace the draft's lines, `version` (author)
POST  /api/prescriptions/<id>/validate      number ORD-AAAA-NNNNN, immutable (author)
POST  /api/prescriptions/<id>/cancel        cancel with a reason, kept (author)
POST  /api/prescriptions/<id>/renew         new identical draft (EF-44)
GET   /api/prescriptions/<id>/pdf           A5 PDF of a validated one (EF-41, audited EF-43)
GET   /api/medications                      catalog, `search` accent-insensitive
GET   /api/prescription-templates           the caller's favorite templates (EF-39)
POST  /api/prescription-templates           new favorite
GET   /api/prescription-templates/<id>      one favorite (the caller's only, else 404)
PATCH /api/prescription-templates/<id>      rename / replace lines, `version`
POST  /api/prescription-templates/<id>/archive  archive (RG-27)

Matrix (§3.2): reading → « Lire le dossier clinique »; drafts, renewals, the catalog and the
favorites → « Modifier un brouillon … d’ordonnance » (author); validate → « … valider une
ordonnance » (author); cancel → « Ajouter un avenant à un document finalisé » (author): the
same cells (médecin auteur only), chosen because cancelling corrects an issued document; it
also applies to a draft. The PDF → « Lire le dossier clinique » (EF-43: download reserved to
the doctor). No DELETE (RG-27).
"""

from typing import Any, ClassVar

from django.db.models import Prefetch, QuerySet
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework import generics, mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.renderers import JSONRenderer
from rest_framework.request import Request
from rest_framework.response import Response

from common.renderers import PDFRenderer
from common.schemas import ErrorSerializer
from documents.views import pdf_response
from prescriptions import services
from prescriptions.filters import MedicationFilter, PrescriptionFilter
from prescriptions.models import (
    Medication,
    Prescription,
    PrescriptionLine,
    PrescriptionTemplate,
    TemplateLine,
)
from prescriptions.serializers import (
    MedicationSerializer,
    PrescriptionCancelSerializer,
    PrescriptionConflictErrorSerializer,
    PrescriptionCreateSerializer,
    PrescriptionSerializer,
    PrescriptionTemplateSerializer,
    PrescriptionUpdateSerializer,
    PrescriptionVersionSerializer,
    RenewSerializer,
    TemplateCreateSerializer,
    TemplateUpdateSerializer,
)
from records.models import Allergy

READ_ERRORS = {401: ErrorSerializer, 403: ErrorSerializer}
QUERY_ERRORS = {**READ_ERRORS, 400: ErrorSerializer}
OBJECT_ERRORS = {**READ_ERRORS, 404: ErrorSerializer}
WRITE_ERRORS = {
    **OBJECT_ERRORS,
    400: ErrorSerializer,
    409: PrescriptionConflictErrorSerializer,
}
DRAFT_ACTION = "clinical_drafts.edit"


def _payload(view: Any, serializer_class: Any) -> dict[str, Any]:
    serializer = serializer_class(data=view.request.data, context=view.get_serializer_context())
    serializer.is_valid(raise_exception=True)
    return dict(serializer.validated_data)


@extend_schema_view(
    list=extend_schema(
        operation_id="prescriptions_list",
        summary="Lister les ordonnances",
        description="25 par page, les plus récentes d’abord. Filtres : patient, consultation, "
        "médecin, statut, période de création (`date_from`, `date_to`, jours locaux) et "
        "`search` (nom, prénom, n° de dossier, CIN ou téléphone du patient). Une ordonnance "
        "annulée reste listée avec son motif (RG-17).",
        responses={200: PrescriptionSerializer(many=True), **QUERY_ERRORS},
    ),
    retrieve=extend_schema(
        operation_id="prescriptions_retrieve",
        summary="Consulter une ordonnance",
        description="`allergy_alerts` liste les lignes qui correspondent à une allergie (RG-18).",
        responses={200: PrescriptionSerializer, **OBJECT_ERRORS},
    ),
)
class PrescriptionViewSet(
    mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet[Prescription]
):
    serializer_class = PrescriptionSerializer
    filterset_class = PrescriptionFilter
    permission_actions: ClassVar[dict[str, str]] = {
        "list": "records.view_clinical",
        "retrieve": "records.view_clinical",
        "create": DRAFT_ACTION,
        "partial_update": DRAFT_ACTION,
        "renew": DRAFT_ACTION,
        "validate": "clinical_documents.finalize",
        "cancel": "clinical_documents.amend",
        "pdf": "records.view_clinical",
    }

    def get_queryset(self) -> QuerySet[Prescription]:
        return (
            Prescription.objects.select_related("doctor", "consultation__patient")
            .prefetch_related(
                Prefetch(
                    "lines",
                    queryset=PrescriptionLine.objects.select_related("medication").order_by(
                        "position"
                    ),
                ),
                Prefetch(
                    "consultation__patient__allergy_set",
                    queryset=Allergy.objects.filter(is_archived=False),
                ),
            )
            .order_by("-created_at", "-id")
        )

    def _respond(self, prescription: Prescription, code: int = status.HTTP_200_OK) -> Response:
        fresh = self.get_queryset().get(pk=prescription.pk)
        return Response(self.get_serializer(fresh).data, status=code)

    @extend_schema(
        operation_id="prescriptions_create",
        summary="Créer une ordonnance brouillon (EF-39)",
        description=(
            "Dans une consultation, par son médecin seulement (sinon 403, RG-17). `template` : "
            "un de vos modèles favoris, dont les lignes sont recopiées."
        ),
        request=PrescriptionCreateSerializer,
        responses={201: PrescriptionSerializer, **WRITE_ERRORS},
    )
    def create(self, request: Request) -> Response:
        data = _payload(self, PrescriptionCreateSerializer)
        prescription = services.create_prescription(
            request.user, data["consultation"], template=data.get("template")
        )
        return self._respond(prescription, status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="prescriptions_partial_update",
        summary="Enregistrer les lignes du brouillon (EF-39, EF-40)",
        description=(
            "Auteur seulement. Remplace toutes les lignes ; `version` obligatoire (RG-26). "
            "Une ligne qui correspond à une allergie du patient (DCI ou classe) est refusée : "
            "409 `allergy_alert` avec `alerts`, sauf si elle porte `override_justification` "
            "(au moins 10 caractères, journalisée sans son texte, RG-18). Ordonnance validée "
            "ou annulée : 409 `prescription_not_draft` (RG-17)."
        ),
        request=PrescriptionUpdateSerializer,
        responses={200: PrescriptionSerializer, **WRITE_ERRORS},
    )
    def partial_update(self, request: Request, pk: Any = None) -> Response:
        prescription = self.get_object()
        data = _payload(self, PrescriptionUpdateSerializer)
        updated = services.update_draft(request.user, prescription, data["version"], data["lines"])
        return self._respond(updated)

    @extend_schema(
        operation_id="prescriptions_validate",
        summary="Valider l’ordonnance (RG-17)",
        description=(
            "Auteur seulement, au moins une ligne (sinon 400 `prescription_empty`). Les alertes "
            "allergie sont revérifiées (409 `allergy_alert`). Attribue le numéro ORD-AAAA-NNNNN ; "
            "l’ordonnance devient immuable et ses lignes s’ajoutent aux traitements en cours "
            "(EF-21)."
        ),
        request=PrescriptionVersionSerializer,
        responses={200: PrescriptionSerializer, **WRITE_ERRORS},
    )
    @action(detail=True, methods=["post"])
    def validate(self, request: Request, pk: Any = None) -> Response:
        prescription = self.get_object()
        version = _payload(self, PrescriptionVersionSerializer)["version"]
        return self._respond(services.validate(request.user, prescription, version))

    @extend_schema(
        operation_id="prescriptions_cancel",
        summary="Annuler l’ordonnance (RG-17)",
        description=(
            "Auteur seulement, avec un motif. L’ordonnance reste visible, barrée, avec son "
            "motif ; ses traitements en cours sont archivés. Déjà annulée : 409 "
            "`prescription_cancelled`."
        ),
        request=PrescriptionCancelSerializer,
        responses={200: PrescriptionSerializer, **WRITE_ERRORS},
    )
    @action(detail=True, methods=["post"])
    def cancel(self, request: Request, pk: Any = None) -> Response:
        prescription = self.get_object()
        data = _payload(self, PrescriptionCancelSerializer)
        return self._respond(
            services.cancel(request.user, prescription, data["version"], data["reason"])
        )

    @extend_schema(
        operation_id="prescriptions_renew",
        summary="Renouveler l’ordonnance (EF-44)",
        description=(
            "Crée une ordonnance brouillon identique à une ordonnance validée (sinon 409 "
            "`prescription_not_renewable`), dans `consultation` (par défaut celle de "
            "l’originale) du même patient, dont vous devez être le médecin (sinon 403). Les "
            "justifications d’allergie ne sont pas recopiées."
        ),
        request=RenewSerializer,
        responses={201: PrescriptionSerializer, **WRITE_ERRORS},
    )
    @action(detail=True, methods=["post"])
    def renew(self, request: Request, pk: Any = None) -> Response:
        # Any doctor may renew a colleague's prescription (shared care, §3.3): the author
        # check applies to the consultation that receives the new draft, in the service.
        source = get_object_or_404(self.get_queryset(), pk=pk)
        data = _payload(self, RenewSerializer)
        renewed = services.renew(request.user, source, data.get("consultation"))
        return self._respond(renewed, status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="prescriptions_pdf",
        summary="Imprimer l’ordonnance en PDF (EF-41)",
        description=(
            "Format A5 : en-tête du cabinet, identité du patient, date, numéro ORD-AAAA-NNNNN, "
            "nom, INPE, signature et cachet du médecin. Médecin seulement (EF-43) ; chaque "
            "impression est journalisée (EF-57). Brouillon ou ordonnance annulée : 409 "
            "`prescription_not_printable`."
        ),
        responses={
            (200, "application/pdf"): OpenApiTypes.BINARY,
            **OBJECT_ERRORS,
            409: ErrorSerializer,
        },
    )
    @action(detail=True, methods=["get"], renderer_classes=[JSONRenderer, PDFRenderer])
    def pdf(self, request: Request, pk: Any = None) -> HttpResponse:
        prescription = self.get_object()
        content = services.print_prescription(request.user, prescription)
        return pdf_response(content, f"{prescription.number}.pdf")


@extend_schema_view(
    list=extend_schema(
        operation_id="medications_list",
        summary="Rechercher dans le catalogue des médicaments",
        description="Médicaments actifs, 25 par page. `search` : DCI, nom ou classe, sans "
        "tenir compte des accents ni de la casse.",
        responses={200: MedicationSerializer(many=True), **QUERY_ERRORS},
    ),
    retrieve=extend_schema(
        operation_id="medications_retrieve",
        summary="Consulter un médicament du catalogue",
        responses={200: MedicationSerializer, **OBJECT_ERRORS},
    ),
)
class MedicationViewSet(
    mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet[Medication]
):
    serializer_class = MedicationSerializer
    filterset_class = MedicationFilter
    permission_actions: ClassVar[dict[str, str]] = {"list": DRAFT_ACTION, "retrieve": DRAFT_ACTION}

    def get_queryset(self) -> QuerySet[Medication]:
        return Medication.objects.filter(is_active=True).order_by("dci", "strength", "form", "id")

    def get_object(self) -> Medication:
        """A catalogue entry has no author: the role check of `clinical_drafts.edit` (doctors
        only) is the whole permission, so there is no object-level ownership check (T-46).
        An unknown, inactive or malformed id is a 404."""
        return generics.get_object_or_404(self.get_queryset(), pk=self.kwargs["pk"])


@extend_schema_view(
    list=extend_schema(
        operation_id="prescription_templates_list",
        summary="Lister vos modèles d’ordonnance favoris (EF-39)",
        responses={200: PrescriptionTemplateSerializer(many=True), **QUERY_ERRORS},
    ),
    retrieve=extend_schema(
        operation_id="prescription_templates_retrieve",
        summary="Consulter un de vos modèles",
        responses={200: PrescriptionTemplateSerializer, **OBJECT_ERRORS},
    ),
)
class PrescriptionTemplateViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet[PrescriptionTemplate],
):
    serializer_class = PrescriptionTemplateSerializer
    permission_actions: ClassVar[dict[str, str]] = {
        "list": DRAFT_ACTION,
        "retrieve": DRAFT_ACTION,
        "create": DRAFT_ACTION,
        "partial_update": DRAFT_ACTION,
        "archive": DRAFT_ACTION,
    }

    def get_queryset(self) -> QuerySet[PrescriptionTemplate]:
        if getattr(self, "swagger_fake_view", False):  # OpenAPI generation: no user
            return PrescriptionTemplate.objects.none()
        templates = PrescriptionTemplate.objects.filter(doctor_id=self.request.user.pk)
        if self.action == "list":
            templates = templates.filter(is_archived=False)
        return templates.prefetch_related(
            Prefetch(
                "lines",
                queryset=TemplateLine.objects.select_related("medication").order_by("position"),
            )
        ).order_by("name", "id")

    def _respond(self, template: PrescriptionTemplate, code: int = status.HTTP_200_OK) -> Response:
        fresh = self.get_queryset().get(pk=template.pk)
        return Response(self.get_serializer(fresh).data, status=code)

    @extend_schema(
        operation_id="prescription_templates_create",
        summary="Créer un modèle favori (EF-39)",
        request=TemplateCreateSerializer,
        responses={201: PrescriptionTemplateSerializer, **QUERY_ERRORS},
    )
    def create(self, request: Request) -> Response:
        data = _payload(self, TemplateCreateSerializer)
        template = services.create_template(request.user, data["name"], data["lines"])
        return self._respond(template, status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="prescription_templates_partial_update",
        summary="Modifier un modèle favori",
        description="Renommer et/ou remplacer les lignes ; `version` obligatoire (RG-26).",
        request=TemplateUpdateSerializer,
        responses={200: PrescriptionTemplateSerializer, **WRITE_ERRORS},
    )
    def partial_update(self, request: Request, pk: Any = None) -> Response:
        template = self.get_object()
        data = _payload(self, TemplateUpdateSerializer)
        version = data.pop("version")
        updated = services.update_template(request.user, template, version, **data)
        return self._respond(updated)

    @extend_schema(
        operation_id="prescription_templates_archive",
        summary="Archiver un modèle favori (RG-27)",
        request=PrescriptionVersionSerializer,
        responses={200: PrescriptionTemplateSerializer, **WRITE_ERRORS},
    )
    @action(detail=True, methods=["post"])
    def archive(self, request: Request, pk: Any = None) -> Response:
        template = self.get_object()
        version = _payload(self, PrescriptionVersionSerializer)["version"]
        return self._respond(services.archive_template(request.user, template, version))
