"""Billing API (M-08: EF-45 → EF-51, RG-20 → RG-25, D-54).

GET   /api/invoices                        list, 25 per page (patient, consultation, status,
                                           issued_from / issued_to, number, archived)
POST  /api/invoices                        new draft (lines act x quantity, discount)
GET   /api/invoices/summary                count, Σ total, Σ remaining per status (same filters)
GET   /api/invoices/<id>                   one invoice, its lines, payments and credit notes
PATCH /api/invoices/<id>                   replace the draft's lines / discount, `version`
POST  /api/invoices/<id>/issue             number FAC-AAAA-NNNNN, immutable (RG-21, RG-22)
POST  /api/invoices/<id>/archive           archive a wrong draft (RG-27, D-54)
POST  /api/invoices/<id>/payments          record a payment (RG-23)
POST  /api/invoices/<id>/credit-notes      credit note AV-AAAA-NNNNN, refund if overpaid (RG-25)
GET   /api/invoices/<id>/pdf               PDF of an issued invoice (audited)
GET   /api/invoices/<id>/amo-simulation    AMO reimbursement simulation (EF-64, D-60)
GET   /api/invoices/<id>/care-sheet        pre-filled care sheet PDF (EF-65, audited)
GET   /api/payments/<id>/receipt           receipt PDF of one payment (EF-48, audited)
GET   /api/billing/acts                    active acts to bill (EF-45)
GET   /api/billing/patients/<id>           patient balance due and totals (EF-50)
GET   /api/billing/cash-closing            payments and refunds of one day per mode (EF-51)
GET   /api/billing/cash-closing/pdf        the same as a PDF (audited)

Matrix (§3.2): reading → « Voir les factures et paiements » (Responsable: read only);
drafts, issue, archive, payments → « Créer une facture, enregistrer un paiement »; credit
notes → « Émettre un avoir ». AMO simulation and care sheet → « Créer une facture, enregistrer
un paiement » (D-60: they show the organism and registration number, D-10). No DELETE (RG-27).
"""

from collections.abc import Mapping
from typing import Any, ClassVar

from django.db.models import Prefetch, QuerySet
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework import generics, mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.renderers import JSONRenderer
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from billing import amo, services
from billing.filters import InvoiceFilter
from billing.models import CreditNote, Invoice, InvoiceLine, Payment
from billing.serializers import (
    AmoSimulationSerializer,
    BillingActSerializer,
    CashClosingQuerySerializer,
    CashClosingSerializer,
    CreditNoteCreateSerializer,
    InvoiceCreateSerializer,
    InvoiceSerializer,
    InvoiceSummarySerializer,
    InvoiceUpdateSerializer,
    InvoiceVersionSerializer,
    PatientBalanceSerializer,
    PaymentCreateSerializer,
)
from common.permissions import HasAction
from common.renderers import PDFRenderer
from common.schemas import ErrorSerializer, StaleVersionErrorSerializer
from documents.views import pdf_response
from patients.models import Patient
from settings_app.models import Act

VIEW = "billing.view"
MANAGE = "billing.manage"
CREDIT = "billing.issue_credit_note"

READ_ERRORS = {401: ErrorSerializer, 403: ErrorSerializer}
QUERY_ERRORS = {**READ_ERRORS, 400: ErrorSerializer}
OBJECT_ERRORS = {**READ_ERRORS, 404: ErrorSerializer}
WRITE_ERRORS = {**OBJECT_ERRORS, 400: ErrorSerializer, 409: StaleVersionErrorSerializer}
PDF_RESPONSES: dict[Any, Any] = {
    (200, "application/pdf"): OpenApiTypes.BINARY,
    **OBJECT_ERRORS,
    409: ErrorSerializer,
}


def _validated(data: Any, serializer_class: Any, context: Mapping[str, Any]) -> dict[str, Any]:
    serializer = serializer_class(data=data, context=context)
    serializer.is_valid(raise_exception=True)
    return dict(serializer.validated_data)


def invoice_queryset() -> QuerySet[Invoice]:
    return Invoice.objects.select_related("patient").prefetch_related(
        Prefetch("lines", queryset=InvoiceLine.objects.select_related("act").order_by("position")),
        Prefetch("payments", queryset=Payment.objects.select_related("received_by")),
        Prefetch(
            "credit_notes",
            queryset=CreditNote.objects.select_related("refund__refunded_by"),
        ),
    )


def invoice_response(invoice: Invoice, code: int = status.HTTP_200_OK) -> Response:
    fresh = invoice_queryset().get(pk=invoice.pk)
    return Response(InvoiceSerializer(fresh).data, status=code)


@extend_schema_view(
    list=extend_schema(
        operation_id="invoices_list",
        summary="Lister les factures",
        description=(
            "25 par page, les plus récentes d’abord. Filtres : patient, consultation, statut "
            "(plusieurs valeurs possibles), période d’émission, numéro. Les brouillons archivés "
            "sont masqués sauf `archived=true`. Avec `patient`, c’est l’historique du patient "
            "(EF-50) : factures, paiements, avoirs et remboursements."
        ),
        responses={200: InvoiceSerializer(many=True), **QUERY_ERRORS},
    ),
    retrieve=extend_schema(
        operation_id="invoices_retrieve",
        summary="Consulter une facture",
        responses={200: InvoiceSerializer, **OBJECT_ERRORS},
    ),
)
class InvoiceViewSet(
    mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet[Invoice]
):
    serializer_class = InvoiceSerializer
    filterset_class = InvoiceFilter
    permission_actions: ClassVar[dict[str, str]] = {
        "list": VIEW,
        "summary": VIEW,
        "retrieve": VIEW,
        "pdf": VIEW,
        "create": MANAGE,
        "partial_update": MANAGE,
        "issue": MANAGE,
        "archive": MANAGE,
        "payments": MANAGE,
        "credit_notes": CREDIT,
        "amo_simulation": MANAGE,
        "care_sheet": MANAGE,
    }

    def get_queryset(self) -> QuerySet[Invoice]:
        return invoice_queryset().order_by("-created_at", "-id")

    def _payload(self, serializer_class: Any) -> dict[str, Any]:
        return _validated(self.request.data, serializer_class, self.get_serializer_context())

    @extend_schema(
        operation_id="invoices_summary",
        summary="Totaux des factures par statut",
        description=(
            "Pour chaque statut présent : nombre de factures, Σ des totaux et Σ des restes à "
            "payer, avec les mêmes filtres que la liste (brouillons archivés masqués sauf "
            "`archived=true`). Sert aux totaux de la liste groupée par statut (EF-46)."
        ),
        responses={200: InvoiceSummarySerializer(many=True), **QUERY_ERRORS},
    )
    @action(detail=False, methods=["get"], pagination_class=None)
    def summary(self, request: Request) -> Response:
        queryset = self.filter_queryset(self.get_queryset())
        rows = services.invoice_summary(queryset)
        return Response(InvoiceSummarySerializer(rows, many=True).data)

    @extend_schema(
        operation_id="invoices_create",
        summary="Créer une facture brouillon (EF-46)",
        description=(
            "Lignes acte x quantité : libellé et prix unitaire viennent du catalogue (EF-45), "
            "un acte désactivé est refusé (400 `act_inactive`). Remise en montant ou en % ; "
            "une remise supérieure au sous-total est refusée (400 `discount_exceeds_subtotal`). "
            "Les totaux sont calculés par le serveur ; tout total envoyé est ignoré (RG-20). "
            "`consultation` : une consultation du même patient, sans autre facture en cours "
            "(409 `consultation_already_invoiced`). Pas de numéro tant que brouillon (RG-22)."
        ),
        request=InvoiceCreateSerializer,
        responses={201: InvoiceSerializer, **WRITE_ERRORS},
    )
    def create(self, request: Request) -> Response:
        data = self._payload(InvoiceCreateSerializer)
        invoice = services.create_draft(
            request.user,
            data["patient"],
            consultation=data.get("consultation"),
            lines=data["lines"],
            discount_type=data["discount_type"],
            discount_value=data["discount_value"],
        )
        return invoice_response(invoice, status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="invoices_partial_update",
        summary="Modifier la facture brouillon (EF-46)",
        description=(
            "`version` obligatoire (RG-26). `lines` remplace toutes les lignes. Facture émise : "
            "409 `invoice_issued` (RG-21) ; brouillon archivé : 409 `invoice_archived`."
        ),
        request=InvoiceUpdateSerializer,
        responses={200: InvoiceSerializer, **WRITE_ERRORS},
    )
    def partial_update(self, request: Request, pk: Any = None) -> Response:
        invoice = self.get_object()
        data = self._payload(InvoiceUpdateSerializer)
        version = data.pop("version")
        return invoice_response(services.update_draft(request.user, invoice, version, **data))

    @extend_schema(
        operation_id="invoices_issue",
        summary="Émettre la facture (RG-21, RG-22)",
        description=(
            "Au moins un acte (sinon 400 `invoice_empty`). Attribue le numéro FAC-AAAA-NNNNN, "
            "continu et sans trou ; la facture devient immuable. Un total nul est permis : la "
            "facture est alors « Payée » (D-54). Journalisé (EF-57)."
        ),
        request=InvoiceVersionSerializer,
        responses={200: InvoiceSerializer, **WRITE_ERRORS},
    )
    @action(detail=True, methods=["post"])
    def issue(self, request: Request, pk: Any = None) -> Response:
        invoice = self.get_object()
        version = self._payload(InvoiceVersionSerializer)["version"]
        return invoice_response(services.issue(request.user, invoice, version))

    @extend_schema(
        operation_id="invoices_archive",
        summary="Archiver une facture brouillon (RG-27)",
        description=(
            "Brouillon seulement : il est conservé, masqué des listes, et sa consultation peut "
            "être facturée à nouveau (D-54). Facture émise : 409 `invoice_issued` (RG-21)."
        ),
        request=InvoiceVersionSerializer,
        responses={200: InvoiceSerializer, **WRITE_ERRORS},
    )
    @action(detail=True, methods=["post"])
    def archive(self, request: Request, pk: Any = None) -> Response:
        invoice = self.get_object()
        version = self._payload(InvoiceVersionSerializer)["version"]
        return invoice_response(services.archive_draft(request.user, invoice, version))

    @extend_schema(
        operation_id="invoices_payments_create",
        summary="Enregistrer un paiement (EF-48, RG-23)",
        description=(
            "Montant strictement positif, au plus le reste à payer (400 `overpayment`), daté "
            "au plus tard d’aujourd’hui (400 `future_date`). Facture brouillon : 409 "
            "`invoice_not_issued` ; annulée : 409 `invoice_cancelled`. Le statut est recalculé "
            "(RG-24). Journalisé (EF-57)."
        ),
        request=PaymentCreateSerializer,
        responses={201: InvoiceSerializer, **WRITE_ERRORS},
    )
    @action(detail=True, methods=["post"])
    def payments(self, request: Request, pk: Any = None) -> Response:
        invoice = self.get_object()
        data = self._payload(PaymentCreateSerializer)
        services.record_payment(
            request.user,
            invoice,
            amount=data["amount"],
            mode=data["mode"],
            paid_on=data.get("paid_on") or timezone.localdate(),
            reference=data.get("reference", ""),
        )
        return invoice_response(invoice, status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="invoices_credit_notes_create",
        summary="Émettre un avoir (EF-49, RG-25)",
        description=(
            "Annule tout ou partie d’une facture émise : montant au plus le total moins les "
            "avoirs déjà émis (400 `credit_note_exceeds_total`), motif obligatoire (400 "
            "`reason_required`). Numéro AV-AAAA-NNNNN. Si les paiements reçus dépassent le "
            "nouveau total, le remboursement de l’excédent est enregistré avec l’avoir : "
            "`refund_mode` est alors obligatoire (400 `refund_mode_required`). Un avoir total "
            "rend la facture « Annulée ». Journalisé (EF-57)."
        ),
        request=CreditNoteCreateSerializer,
        responses={201: InvoiceSerializer, **WRITE_ERRORS},
    )
    @action(detail=True, methods=["post"], url_path="credit-notes")
    def credit_notes(self, request: Request, pk: Any = None) -> Response:
        invoice = self.get_object()
        data = self._payload(CreditNoteCreateSerializer)
        services.issue_credit_note(
            request.user,
            invoice,
            amount=data["amount"],
            reason=data["reason"],
            refund_mode=data.get("refund_mode"),
        )
        return invoice_response(invoice, status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="invoices_pdf",
        summary="Imprimer la facture en PDF (EF-46)",
        description=(
            "Facture émise seulement (brouillon : 409 `invoice_not_issued`) : en-tête du "
            "cabinet, patient, numéro, lignes, remise, totaux en MAD, avoirs, payé et reste à "
            "payer. Chaque impression est journalisée (EF-57)."
        ),
        responses=PDF_RESPONSES,
    )
    @action(detail=True, methods=["get"], renderer_classes=[JSONRenderer, PDFRenderer])
    def pdf(self, request: Request, pk: Any = None) -> HttpResponse:
        invoice = self.get_object()
        content = services.print_invoice(request.user, invoice)
        return pdf_response(content, f"{invoice.number}.pdf")

    @extend_schema(
        operation_id="invoices_amo_simulation",
        summary="Simuler le remboursement AMO de la facture (EF-64, D-60)",
        description=(
            "Calculé à chaque appel avec les règles actuelles (organisme du patient, base, taux "
            "ou taux ALD) : part remboursée et part patient estimées, par ligne et au total. "
            "Rien n’est enregistré. `to_verify` signale une règle « À vérifier auprès de "
            "l’ANAM »."
        ),
        responses={200: AmoSimulationSerializer, **OBJECT_ERRORS},
    )
    @action(detail=True, methods=["get"], url_path="amo-simulation")
    def amo_simulation(self, request: Request, pk: Any = None) -> Response:
        return Response(AmoSimulationSerializer(amo.simulate(self.get_object())).data)

    @extend_schema(
        operation_id="invoices_care_sheet",
        summary="Imprimer la feuille de soins pré-remplie (EF-65)",
        description=(
            "Facture émise et non annulée (409 `invoice_not_issued` / `invoice_cancelled`) "
            "d’un patient couvert (409 `patient_not_covered`) : organisme, n° "
            "d’immatriculation, ALD, médecin de la consultation, date et actes. Aucune donnée "
            "clinique (D-11). Chaque impression est journalisée (EF-57)."
        ),
        responses=PDF_RESPONSES,
    )
    @action(
        detail=True,
        methods=["get"],
        url_path="care-sheet",
        renderer_classes=[JSONRenderer, PDFRenderer],
    )
    def care_sheet(self, request: Request, pk: Any = None) -> HttpResponse:
        invoice = self.get_object()
        content = amo.print_care_sheet(request.user, invoice)
        return pdf_response(content, f"feuille-de-soins-{invoice.number}.pdf")


class PaymentViewSet(viewsets.GenericViewSet[Payment]):
    permission_actions: ClassVar[dict[str, str]] = {"receipt": VIEW}
    filterset_class = None

    def get_queryset(self) -> QuerySet[Payment]:
        return Payment.objects.select_related("invoice__patient", "received_by")

    @extend_schema(
        operation_id="payments_receipt",
        summary="Reçu PDF d’un paiement (EF-48)",
        description=(
            "Facture, patient, date, montant, mode, référence, encaissé par et reste à payer "
            "après ce paiement. Chaque impression est journalisée (EF-57)."
        ),
        responses=PDF_RESPONSES,
    )
    @action(detail=True, methods=["get"], renderer_classes=[JSONRenderer, PDFRenderer])
    def receipt(self, request: Request, pk: Any = None) -> HttpResponse:
        payment = self.get_object()
        content = services.print_receipt(request.user, payment)
        return pdf_response(content, f"recu-{payment.invoice.number}-{payment.paid_on}.pdf")


@extend_schema_view(
    get=extend_schema(
        operation_id="billing_acts_list",
        summary="Actes à facturer (EF-45)",
        description="Actes actifs du catalogue, triés par code, 25 par page.",
        responses={200: BillingActSerializer(many=True), **READ_ERRORS},
    )
)
class BillingActListView(generics.ListAPIView[Act]):
    permission_classes = [HasAction(MANAGE)]
    serializer_class = BillingActSerializer
    filterset_class = None

    def get_queryset(self) -> QuerySet[Act]:
        return Act.objects.filter(is_active=True).order_by("code", "id")


class PatientBalanceView(APIView):
    permission_classes = [HasAction(VIEW)]

    @extend_schema(
        operation_id="billing_patient_balance",
        summary="Solde d’un patient (EF-50)",
        description=(
            "Solde dû (reste à payer des factures émises), nombre de factures émises, total "
            "facturé net des avoirs, total payé net des remboursements. Le détail des factures, "
            "paiements et avoirs : `GET /api/invoices?patient=<id>`."
        ),
        responses={200: PatientBalanceSerializer, **OBJECT_ERRORS},
    )
    def get(self, request: Request, pk: Any) -> Response:
        patient = get_object_or_404(Patient, pk=pk)
        return Response(PatientBalanceSerializer(services.patient_balance(patient)).data)


def _day(request: Request) -> Any:
    query = _validated(request.query_params, CashClosingQuerySerializer, {})
    return query.get("date") or timezone.localdate()


class CashClosingView(APIView):
    permission_classes = [HasAction(VIEW)]

    @extend_schema(
        operation_id="billing_cash_closing",
        summary="Clôture de caisse (EF-51)",
        description=(
            "Paiements et remboursements d’un jour (Africa/Casablanca, aujourd’hui par défaut) "
            "par mode, et le net du jour. Rapport seulement : la journée n’est pas verrouillée "
            "(D-54)."
        ),
        parameters=[CashClosingQuerySerializer],
        responses={200: CashClosingSerializer, **QUERY_ERRORS},
    )
    def get(self, request: Request) -> Response:
        return Response(CashClosingSerializer(services.cash_closing(_day(request))).data)


class CashClosingPdfView(APIView):
    permission_classes = [HasAction(VIEW)]
    renderer_classes = [JSONRenderer, PDFRenderer]

    @extend_schema(
        operation_id="billing_cash_closing_pdf",
        summary="Clôture de caisse en PDF (EF-51)",
        description="Le même rapport en PDF ; chaque impression est journalisée (EF-57).",
        parameters=[CashClosingQuerySerializer],
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, **QUERY_ERRORS},
    )
    def get(self, request: Request) -> HttpResponse:
        day = _day(request)
        content = services.print_cash_closing(request.user, day)
        return pdf_response(content, f"cloture-caisse-{day.isoformat()}.pdf")
