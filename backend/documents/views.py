"""Patient documents API (EF-24, EF-42, EF-43). Doctor only (§3.2, RG-30).

GET   /api/patients/<id>/attachments        list (`include_archived=true`)
POST  /api/patients/<id>/attachments        upload (multipart: file, title)
POST  /api/documents/<id>/download-link     signed link, valid 5 minutes (attachments)
GET   /api/documents/<id>/download?token=…  the file, for the user the link was issued to
POST  /api/documents/<id>/archive           archive an attachment (RG-27, no DELETE)
GET   /api/consultations/<id>/documents     certificates and letters of a consultation
POST  /api/consultations/<id>/documents     issue one from a template (author, EF-42)
GET   /api/documents/<id>/pdf               print a certificate or letter (audited, EF-43)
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
from common.renderers import AnyFileRenderer, PDFRenderer
from common.schemas import ErrorSerializer, StaleVersionErrorSerializer
from consultations.models import Consultation
from documents import services
from documents.models import Document
from documents.serializers import (
    AttachmentUploadSerializer,
    DocumentIssueSerializer,
    DocumentSerializer,
    DownloadLinkSerializer,
    GeneratedDocumentSerializer,
)
from patients.models import Patient

VIEW = "records.view_clinical"
EDIT = "records.edit_history"
ISSUE = "clinical_documents.finalize"

READ_ERRORS = {401: ErrorSerializer, 403: ErrorSerializer, 404: ErrorSerializer}
WRITE_ERRORS = {**READ_ERRORS, 400: ErrorSerializer, 409: StaleVersionErrorSerializer}


def _document(document_id: Any) -> Document:
    return get_object_or_404(Document.objects.defer("content"), pk=document_id)


def pdf_response(content: bytes, file_name: str) -> HttpResponse:
    """A printed PDF (EF-41 → EF-43): inline, so it can be previewed, and never cached."""
    response = HttpResponse(content, content_type="application/pdf")
    response["Content-Disposition"] = content_disposition_header(False, file_name) or "inline"
    response["Content-Length"] = str(len(content))
    response["X-Content-Type-Options"] = "nosniff"
    response["Cache-Control"] = "no-store"
    return response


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
        description=(
            "Aucune suppression : le document reste dans la base et dans l’export. Un "
            "certificat ou une lettre émis ne s’archive pas : 400 `document_not_archivable` "
            "(RG-16)."
        ),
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


class ConsultationDocumentsView(mixins.ListModelMixin, generics.GenericAPIView[Document]):
    serializer_class = GeneratedDocumentSerializer
    filter_backends = ()  # 25 per page (D-05), like every list
    permission_actions: ClassVar[dict[str, str]] = {"get": VIEW, "post": ISSUE}

    def get_queryset(self) -> Any:
        consultation = get_object_or_404(Consultation, pk=self.kwargs["consultation_id"])
        return services.generated_documents(consultation)

    @extend_schema(
        operation_id="consultation_documents_list",
        summary="Lister les certificats et lettres d’une consultation (EF-42)",
        responses={200: GeneratedDocumentSerializer(many=True), **READ_ERRORS},
    )
    def get(self, request: Request, consultation_id: Any) -> Response:
        return self.list(request)

    @extend_schema(
        operation_id="consultation_documents_create",
        summary="Émettre un certificat ou une lettre d’orientation (EF-42)",
        description=(
            "Par le médecin de la consultation seulement (sinon 403). Certificat d’aptitude : "
            "`purpose` ; arrêt de travail : `leave_start` et `leave_days` (1 à 365) ; lettre "
            "d’orientation : `recipient` et `body`. Le document reçoit son numéro (CRT-AAAA-NNNNN "
            "pour un certificat, LET-AAAA-NNNNN pour une lettre) et son PDF, figé dès "
            "l’émission (RG-16). Émission journalisée (EF-57)."
        ),
        request=DocumentIssueSerializer,
        responses={201: GeneratedDocumentSerializer, **READ_ERRORS, 400: ErrorSerializer},
    )
    def post(self, request: Request, consultation_id: Any) -> Response:
        consultation = get_object_or_404(Consultation, pk=consultation_id)
        body = DocumentIssueSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        data = dict(body.validated_data)
        document_type = data.pop("type")
        document = services.issue_document(request.user, consultation, document_type, **data)
        return Response(
            GeneratedDocumentSerializer(document, context={"request": request}).data,
            status=status.HTTP_201_CREATED,
        )


class DocumentPdfView(APIView):
    permission_classes = [HasAction(VIEW)]
    renderer_classes = [JSONRenderer, PDFRenderer]

    @extend_schema(
        operation_id="documents_pdf",
        summary="Imprimer un certificat ou une lettre (EF-43)",
        description=(
            "Le PDF figé à l’émission. Médecin seulement ; chaque impression est journalisée "
            "(EF-57). Une pièce jointe n’est pas servie ici (404) : utilisez son lien signé."
        ),
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, **READ_ERRORS},
    )
    def get(self, request: Request, document_id: Any) -> HttpResponse:
        document = services.print_document(request.user, document_id)
        return pdf_response(bytes(document.content), document.file_name)
