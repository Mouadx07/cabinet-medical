"""Consultation API (M-06: EF-33 → EF-37, RG-14 → RG-16, D-47). Doctor only (§3.2, RG-30).

GET   /api/consultations                     list, 25 per page (filters patient, doctor, status)
POST  /api/consultations                     start a draft: from an appointment or the record
GET   /api/consultations/<id>                one consultation, its amendments, abnormal vitals
PATCH /api/consultations/<id>                draft autosave, `version` required (author only)
POST  /api/consultations/<id>/finalize       lock and timestamp (author only)
POST  /api/consultations/<id>/finalize-and-invoice  finalize + draft invoice (author, EF-38)
POST  /api/consultations/<id>/amendments     append an amendment to a finalized one (author)
POST  /api/consultations/<id>/ai/soap-draft  SOAP draft from the notes (author, T-34, §7.2)
POST  /api/consultations/<id>/ai/summary     record summary with sources, read only (T-52)
POST  /api/consultations/<id>/ai/transcribe  dictation, raw audio body, never stored (T-51)

No DELETE (RG-27).
"""

from typing import Any, ClassVar

from django.db.models import QuerySet
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.request import Request
from rest_framework.response import Response

from ai_gateway import services as ai_services
from ai_gateway.parsers import AUDIO_MEDIA_TYPE, AudioParser
from ai_gateway.serializers import (
    PatientSummaryResponseSerializer,
    SoapDraftNotesSerializer,
    SoapDraftResponseSerializer,
    TranscriptionResponseSerializer,
)
from ai_gateway.throttles import AIThrottle
from billing import services as billing
from billing.serializers import InvoiceSerializer
from billing.views import invoice_response
from common.schemas import ErrorSerializer
from consultations import services
from consultations.filters import ConsultationFilter
from consultations.models import Consultation
from consultations.serializers import (
    AmendmentCreateSerializer,
    AmendmentSerializer,
    ConsultationConflictErrorSerializer,
    ConsultationCreateSerializer,
    ConsultationSerializer,
    ConsultationUpdateSerializer,
    FinalizeSerializer,
)

READ_ERRORS = {401: ErrorSerializer, 403: ErrorSerializer}
QUERY_ERRORS = {**READ_ERRORS, 400: ErrorSerializer}
OBJECT_ERRORS = {**READ_ERRORS, 404: ErrorSerializer}
WRITE_ERRORS = {
    **OBJECT_ERRORS,
    400: ErrorSerializer,
    409: ConsultationConflictErrorSerializer,
}


@extend_schema_view(
    list=extend_schema(
        operation_id="consultations_list",
        summary="Lister les consultations",
        description=(
            "25 par page, les plus récentes d’abord. Filtres : patient, médecin, statut, "
            "rendez-vous, période (`date_from`, `date_to`, jours locaux) et `search` (nom, "
            "prénom, n° de dossier, CIN ou téléphone du patient)."
        ),
        responses={200: ConsultationSerializer(many=True), **QUERY_ERRORS},
    ),
    retrieve=extend_schema(
        operation_id="consultations_retrieve",
        summary="Consulter une consultation et ses avenants (RG-16)",
        description="`abnormal` liste les constantes à surligner (RG-15).",
        responses={200: ConsultationSerializer, **OBJECT_ERRORS},
    ),
)
class ConsultationViewSet(
    mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet[Consultation]
):
    serializer_class = ConsultationSerializer
    filterset_class = ConsultationFilter
    permission_actions: ClassVar[dict[str, str]] = {
        "list": "records.view_clinical",
        "retrieve": "records.view_clinical",
        "create": "consultations.create",
        "partial_update": "clinical_drafts.edit",
        "finalize": "clinical_documents.finalize",
        # EF-38: finalizing is the author's right; the service also requires billing.manage.
        "finalize_and_invoice": "clinical_documents.finalize",
        "amendments": "clinical_documents.amend",
        "soap_draft": "ai.use",
        "transcribe": "ai.use",
        "patient_summary": "ai.use",
    }

    def get_queryset(self) -> QuerySet[Consultation]:
        return (
            Consultation.objects.select_related("doctor", "patient")
            .prefetch_related("amendments__author")
            .order_by("-date", "-created_at")
        )

    def _payload(self, serializer_class: Any) -> dict[str, Any]:
        serializer = serializer_class(data=self.request.data, context=self.get_serializer_context())
        serializer.is_valid(raise_exception=True)
        return dict(serializer.validated_data)

    def _respond(self, consultation: Consultation, code: int = status.HTTP_200_OK) -> Response:
        fresh = self.get_queryset().get(pk=consultation.pk)
        return Response(self.get_serializer(fresh).data, status=code)

    @extend_schema(
        operation_id="consultations_create",
        summary="Démarrer une consultation (EF-33)",
        description=(
            "Depuis la salle d’attente (`appointment`, rendez-vous « En consultation » : "
            "sinon 409 `appointment_not_in_consultation`) ou depuis le dossier (`patient`, sans "
            "rendez-vous). Un rendez-vous donne au plus une consultation (RG-14) : 409 "
            "`consultation_exists` avec `consultation_id`. Le médecin appelant en est l’auteur."
        ),
        request=ConsultationCreateSerializer,
        responses={201: ConsultationSerializer, **WRITE_ERRORS},
    )
    def create(self, request: Request) -> Response:
        data = self._payload(ConsultationCreateSerializer)
        consultation = services.create_consultation(
            request.user, patient=data.get("patient"), appointment=data.get("appointment")
        )
        return self._respond(consultation, status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="consultations_partial_update",
        summary="Enregistrer le brouillon (EF-34 → EF-36)",
        description=(
            "Auteur seulement. `version` obligatoire (RG-26). Constantes hors plage refusées "
            "(RG-15, systolique > diastolique) ; IMC calculé par le serveur. Consultation "
            "finalisée : 409 `consultation_finalized` (RG-16)."
        ),
        request=ConsultationUpdateSerializer,
        responses={200: ConsultationSerializer, **WRITE_ERRORS},
    )
    def partial_update(self, request: Request, pk: Any = None) -> Response:
        consultation = self.get_object()
        data = self._payload(ConsultationUpdateSerializer)
        version = data.pop("version")
        updated = services.update_draft(request.user, consultation, version, **data)
        return self._respond(updated)

    @extend_schema(
        operation_id="consultations_finalize",
        summary="Finaliser la consultation (EF-37)",
        description=(
            "Auteur seulement. Verrouille et horodate la consultation ; son rendez-vous passe "
            "« En consultation → Terminé » (D-47). Déjà finalisée : 409 "
            "`consultation_already_finalized`."
        ),
        request=FinalizeSerializer,
        responses={200: ConsultationSerializer, **WRITE_ERRORS},
    )
    @action(detail=True, methods=["post"])
    def finalize(self, request: Request, pk: Any = None) -> Response:
        consultation = self.get_object()
        version = self._payload(FinalizeSerializer)["version"]
        return self._respond(services.finalize(request.user, consultation, version))

    @extend_schema(
        operation_id="consultations_finalize_and_invoice",
        summary="Terminer et facturer (EF-38)",
        description=(
            "Auteur seulement. Finalise la consultation (comme `finalize`) et crée sa facture "
            "brouillon avec l’acte par défaut du type de rendez-vous ; sans rendez-vous ou "
            "sans acte par défaut actif, le brouillon n’a pas de ligne (D-54). Tout ou rien : "
            "si la facture ne peut pas être créée, la consultation reste brouillon. Déjà "
            "finalisée : 409 `consultation_already_finalized`."
        ),
        request=FinalizeSerializer,
        responses={201: InvoiceSerializer, **WRITE_ERRORS},
    )
    @action(detail=True, methods=["post"], url_path="finalize-and-invoice")
    def finalize_and_invoice(self, request: Request, pk: Any = None) -> Response:
        consultation = self.get_object()
        version = self._payload(FinalizeSerializer)["version"]
        invoice = billing.finalize_and_invoice(request.user, consultation, version)
        return invoice_response(invoice, status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="consultations_amendments_create",
        summary="Ajouter un avenant (RG-16)",
        description=(
            "Auteur seulement, sur une consultation finalisée (sinon 409 "
            "`consultation_not_finalized`). L’original reste intact ; l’avenant ne se modifie "
            "ni ne se supprime."
        ),
        request=AmendmentCreateSerializer,
        responses={201: AmendmentSerializer, **WRITE_ERRORS},
    )
    @action(detail=True, methods=["post"])
    def amendments(self, request: Request, pk: Any = None) -> Response:
        consultation = self.get_object()
        data = self._payload(AmendmentCreateSerializer)
        amendment = services.add_amendment(request.user, consultation, **data)
        return Response(
            AmendmentSerializer(amendment, context=self.get_serializer_context()).data,
            status=status.HTTP_201_CREATED,
        )

    @extend_schema(
        operation_id="consultations_ai_soap_draft",
        summary="Générer un brouillon SOAP avec l’assistant IA local (IA-F1)",
        description=(
            "Médecin auteur seulement (IA-01, sinon 403), sur une consultation en brouillon "
            "(sinon 409 `consultation_finalized`). Seuls les notes, l’âge et le sexe partent "
            "vers le modèle local ; le nom, le prénom, la CIN, le téléphone et l’e-mail du "
            "patient présents dans les notes sont masqués (IA-05). Rien n’est enregistré dans "
            "la consultation : le médecin accepte chaque section ensuite (IA-03). 10 appels "
            "par minute et par utilisateur (IA-08, sinon 429 `throttled`). Erreurs contrôlées "
            "(IA-04) : 503 `ai_unavailable`, 504 `ai_timeout`, 502 `ai_invalid_output` ; "
            "503 `ai_busy` quand une autre génération est en cours (D-61) ; "
            "409 `patient_sex_unsupported`."
        ),
        request=SoapDraftNotesSerializer,
        responses={
            200: SoapDraftResponseSerializer,
            **WRITE_ERRORS,
            409: ErrorSerializer,
            429: ErrorSerializer,
            502: ErrorSerializer,
            503: ErrorSerializer,
            504: ErrorSerializer,
        },
    )
    @action(
        detail=True,
        methods=["post"],
        url_path="ai/soap-draft",
        throttle_classes=[AIThrottle],
    )
    def soap_draft(self, request: Request, pk: Any = None) -> Response:
        consultation = self.get_object()
        notes = self._payload(SoapDraftNotesSerializer)["notes"]
        result = ai_services.generate_soap_draft(request.user, consultation, notes)
        return Response(SoapDraftResponseSerializer(result).data)

    @extend_schema(
        operation_id="consultations_ai_patient_summary",
        summary="Synthèse du dossier avant la consultation, par l’assistant IA local (IA-F3)",
        description=(
            "Médecin auteur seulement (IA-01, sinon 403), sur une consultation en brouillon "
            "(sinon 409 `consultation_finalized`). Le modèle local reçoit l’âge, le sexe et "
            "les 10 dernières consultations finalisées du patient (date, motif, diagnostic et "
            "CIM-10, conduite à tenir, avenants), sous des références opaques ; le nom, la "
            "CIN, le téléphone et l’e-mail présents dans les textes sont masqués (IA-05). "
            "Réponse : 5 phrases au plus, chacune avec ses consultations sources. Brouillon "
            "en lecture seule : rien n’est enregistré (RG-19). Sans consultation finalisée, "
            "le modèle n’est pas appelé et `sentences` est vide. 10 appels par minute et par "
            "utilisateur (IA-08, sinon 429 `throttled`). Erreurs contrôlées (IA-04) : 503 "
            "`ai_unavailable`, 504 `ai_timeout`, 502 `ai_invalid_output` ; 503 `ai_busy` "
            "quand une autre génération est en cours (D-61) ; 409 "
            "`patient_sex_unsupported`."
        ),
        request=None,
        responses={
            200: PatientSummaryResponseSerializer,
            **OBJECT_ERRORS,
            409: ErrorSerializer,
            429: ErrorSerializer,
            502: ErrorSerializer,
            503: ErrorSerializer,
            504: ErrorSerializer,
        },
    )
    @action(
        detail=True,
        methods=["post"],
        url_path="ai/summary",
        throttle_classes=[AIThrottle],
    )
    def patient_summary(self, request: Request, pk: Any = None) -> Response:
        consultation = self.get_object()
        result = ai_services.generate_patient_summary(request.user, consultation)
        return Response(PatientSummaryResponseSerializer(result).data)

    @extend_schema(
        operation_id="consultations_ai_transcribe",
        summary="Transcrire une dictée avec l’assistant IA local (IA-F2)",
        description=(
            "Médecin auteur seulement (sinon 403), sur une consultation en brouillon (sinon 409 "
            "`consultation_finalized`). Corps : l’enregistrement brut du micro (WebM/Opus, "
            "Ogg/Opus, MP4/AAC ou WAV), 60 s et 3 Mio au plus. L’audio reste en mémoire et "
            "n’est jamais stocké (IA-10) ; le texte est renvoyé seulement, le médecin "
            "l’insère dans ses notes. 10 appels par minute et par utilisateur (IA-08, sinon "
            "429 `throttled`). Erreurs : 400 `audio_empty`, `audio_invalid`, `audio_too_long`, "
            "`audio_too_large` ; 415 `unsupported_media_type` ; 503 `ai_unavailable`, 504 "
            "`ai_timeout`, 502 `ai_invalid_output` (IA-04)."
        ),
        request={AUDIO_MEDIA_TYPE: OpenApiTypes.BINARY},
        responses={
            200: TranscriptionResponseSerializer,
            **OBJECT_ERRORS,
            400: ErrorSerializer,
            409: ErrorSerializer,
            415: ErrorSerializer,
            429: ErrorSerializer,
            502: ErrorSerializer,
            503: ErrorSerializer,
            504: ErrorSerializer,
        },
    )
    @action(
        detail=True,
        methods=["post"],
        url_path="ai/transcribe",
        parser_classes=[AudioParser],
        throttle_classes=[AIThrottle],
    )
    def transcribe(self, request: Request, pk: Any = None) -> Response:
        consultation = self.get_object()
        # Checked before the body is read: another doctor's audio is never even read.
        ai_services.ensure_author_draft(request.user, consultation)
        audio = request.data if isinstance(request.data, bytes) else b""
        result = ai_services.transcribe(request.user, consultation, audio)
        return Response(TranscriptionResponseSerializer(result).data)
