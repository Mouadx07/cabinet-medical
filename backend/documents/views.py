"""Medical attachments API (EF-24). Doctor only (§3.2, RG-30).

GET   /api/patients/<id>/attachments        list (`include_archived=true`)
POST  /api/patients/<id>/attachments        upload (multipart: file, title)
POST  /api/documents/<id>/download-link     signed link, valid 5 minutes
GET   /api/documents/<id>/download?token=…  the file, for the user the link was issued to
POST  /api/documents/<id>/archive           archive (RG-27, no DELETE)
"""

from typing import Any, ClassVar

from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.utils.http import content_disposition_header
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import generics, mixins, serializers, status
from rest_framework.parsers import MultiPartParser
from rest_framework.renderers import JSONRenderer
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.serializers import VersionSerializer
from common.permissions import HasAction
from common.renderers import AnyFileRenderer
from common.schemas import ErrorSerializer, StaleVersionErrorSerializer
from documents import services
from documents.models import Document
from documents.serializers import (
    AttachmentUploadSerializer,
    DocumentSerializer,
    DownloadLinkSerializer,
)
from patients.models import Patient

VIEW = "records.view_clinical"
EDIT = "records.edit_history"

READ_ERRORS = {401: ErrorSerializer, 403: ErrorSerializer, 404: ErrorSerializer}
WRITE_ERRORS = {**READ_ERRORS, 400: ErrorSerializer, 409: StaleVersionErrorSerializer}


def _document(document_id: Any) -> Document:
    return get_object_or_404(Document.objects.defer("content"), pk=document_id)


class PatientAttachmentsView(mixins.ListModelMixin, generics.GenericAPIView[Document]):
    serializer_class = DocumentSerializer
    filter_backends = ()  # 25 per page (D-05), like every list
    permission_actions: ClassVar[dict[str, str]] = {"get": VIEW, "post": EDIT}
    parser_classes = (MultiPartParser,)

    def get_queryset(self) -> Any:
        patient = get_object_or_404(Patient, pk=self.kwargs["patient_id"])
        include = self.request.query_params.get("include_archived", "").lower() in ("true", "1")
        return services.attachments(patient, include_archived=include)

    @extend_schema(
        operation_id="attachments_list",
        summary="Lister les pièces jointes d’un patient (EF-24)",
        parameters=[
            OpenApiParameter(
                "include_archived", OpenApiTypes.BOOL, description="Inclure les archivées."
            )
        ],
        responses={200: DocumentSerializer(many=True), **READ_ERRORS},
    )
    def get(self, request: Request, patient_id: Any) -> Response:
        return self.list(request)

    @extend_schema(
        operation_id="attachments_create",
        summary="Ajouter une pièce jointe (EF-24)",
        description=(
            "PDF, JPG ou PNG de 10 Mo au plus. Le type réel est lu dans le contenu du fichier : "
            "une extension trompeuse est refusée. Le fichier n’est jamais servi par le serveur "
            "web ; il se télécharge par un lien signé valable 5 minutes."
        ),
        request={"multipart/form-data": AttachmentUploadSerializer},
        responses={201: DocumentSerializer, **READ_ERRORS, 400: ErrorSerializer},
    )
    def post(self, request: Request, patient_id: Any) -> Response:
        patient = get_object_or_404(Patient, pk=patient_id)
        body = AttachmentUploadSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        document = services.add_attachment(
            request.user,
            patient,
            body.validated_data["file"],
            body.validated_data.get("title", ""),
        )
        return Response(
            DocumentSerializer(document, context={"request": request}).data,
            status=status.HTTP_201_CREATED,
        )


class DocumentDownloadLinkView(APIView):
    permission_classes = [HasAction(VIEW)]

    @extend_schema(
        operation_id="documents_download_link",
        summary="Obtenir un lien de téléchargement signé (EF-24)",
        description="Le lien vaut 5 minutes, pour l’utilisateur qui l’a demandé uniquement.",
        request=None,
        responses={200: DownloadLinkSerializer, **READ_ERRORS, 400: ErrorSerializer},
    )
    def post(self, request: Request, document_id: Any) -> Response:
        document = _document(document_id)
        token, expires_at = services.download_link(request.user, document)
        url = reverse("document-download", kwargs={"document_id": document.pk})
        return Response(
            DownloadLinkSerializer({"url": f"{url}?token={token}", "expires_at": expires_at}).data
        )


class DownloadQuerySerializer(serializers.Serializer):
    token = serializers.CharField(help_text="Jeton du lien signé.")


class DocumentDownloadView(APIView):
    permission_classes = [HasAction(VIEW)]
    renderer_classes = [JSONRenderer, AnyFileRenderer]

    @extend_schema(
        operation_id="documents_download",
        summary="Télécharger une pièce jointe par son lien signé (EF-24)",
        description=(
            "Lien expiré (`link_expired`), modifié ou émis pour un autre utilisateur "
            "(`link_invalid`) → 403. Document archivé → 400 `document_archived`."
        ),
        parameters=[DownloadQuerySerializer],
        responses={
            (200, "application/octet-stream"): OpenApiTypes.BINARY,
            **READ_ERRORS,
            400: ErrorSerializer,
        },
    )
    def get(self, request: Request, document_id: Any) -> HttpResponse:
        query = DownloadQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        document = services.open_download(request.user, document_id, query.validated_data["token"])
        response = HttpResponse(bytes(document.content), content_type=document.media_type)
        response["Content-Disposition"] = content_disposition_header(True, document.file_name)
        response["Content-Length"] = str(document.size)
        response["X-Content-Type-Options"] = "nosniff"
        response["Cache-Control"] = "no-store"
        return response


class DocumentArchiveView(APIView):
    permission_classes = [HasAction(EDIT)]

    @extend_schema(
        operation_id="documents_archive",
        summary="Archiver une pièce jointe (RG-27)",
        description="Aucune suppression : le document reste dans la base et dans l’export.",
        request=VersionSerializer,
        responses={200: DocumentSerializer, **WRITE_ERRORS},
    )
    def post(self, request: Request, document_id: Any) -> Response:
        body = VersionSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        document = services.archive_document(
            request.user, _document(document_id), body.validated_data["version"]
        )
        return Response(DocumentSerializer(document, context={"request": request}).data)
