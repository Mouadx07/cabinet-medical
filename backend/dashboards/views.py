"""Launcher "Aujourd’hui" cards and systray notifications (T-13, D-04, D-42), and the
dashboards app (T-42, EF-52 → EF-56).

GET  /api/home                          launcher cards of the caller's role
GET  /api/notifications                 systray bell
GET  /api/search?q=                     command palette (EF-69): data sections by role
GET  /api/dashboards/activity           the caller's activity dashboard (EF-52, EF-53, EF-54)
GET  /api/dashboards/activity/export    the manager's indicators as CSV (EF-54, audited)
GET  /api/dashboards/system-health      services, version, last backup (EF-56)
"""

from typing import Any

from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework.renderers import JSONRenderer
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from common.permissions import HasAction
from common.renderers import CSVRenderer
from common.schemas import ErrorSerializer
from dashboards import search_services, services
from dashboards.serializers import (
    ActivityQuerySerializer,
    DashboardQuerySerializer,
    DashboardSerializer,
    HomeSerializer,
    NotificationsSerializer,
    SearchQuerySerializer,
    SearchResultsSerializer,
    SystemHealthSerializer,
)

ERRORS = {401: ErrorSerializer, 403: ErrorSerializer}
QUERY_ERRORS = {400: ErrorSerializer, **ERRORS}
TAG = ["home"]
DASHBOARD_TAG = ["dashboards"]


class HomeView(APIView):
    permission_classes = [HasAction("home.view")]

    @extend_schema(
        operation_id="home_retrieve",
        tags=TAG,
        summary="Cartes « Aujourd’hui » du lanceur (D-42)",
        responses={200: HomeSerializer, **ERRORS},
    )
    def get(self, request: Request) -> Response:
        cards = services.home_cards(request.user)  # type: ignore[arg-type]
        return Response(HomeSerializer({"cards": cards}).data)


class NotificationsView(APIView):
    permission_classes = [HasAction("home.view")]

    @extend_schema(
        operation_id="notifications_list",
        tags=TAG,
        summary="Notifications de la cloche, interrogées toutes les 30 s (D-04)",
        responses={200: NotificationsSerializer, **ERRORS},
    )
    def get(self, request: Request) -> Response:
        body = services.notifications(request.user)  # type: ignore[arg-type]
        return Response(NotificationsSerializer(body).data)


class SearchView(APIView):
    """Every role reaches the palette (`home.view`); each data section is gated by the matrix
    action of the data it shows (dashboards.search_services)."""

    permission_classes = [HasAction("home.view")]

    @extend_schema(
        operation_id="search_list",
        tags=TAG,
        summary="Recherche globale de la palette Ctrl+K (EF-69)",
        description=(
            "Patients (actifs), rendez-vous et factures correspondant au texte, 5 au plus par "
            "section. Une section n’est présente que si le rôle peut la lire (§3.2) ; aucune "
            "donnée clinique, quel que soit le rôle."
        ),
        parameters=[SearchQuerySerializer],
        responses={200: SearchResultsSerializer, **QUERY_ERRORS},
    )
    def get(self, request: Request) -> Response:
        query = SearchQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        results = search_services.global_search(
            request.user,  # type: ignore[arg-type]
            query.validated_data["q"],
        )
        return Response(SearchResultsSerializer(results).data)


def _query(
    request: Request, serializer_class: type[DashboardQuerySerializer]
) -> services.DashboardQuery:
    serializer = serializer_class(data=request.query_params)
    serializer.is_valid(raise_exception=True)
    data: dict[str, Any] = dict(serializer.validated_data)
    return services.DashboardQuery(**data)


class ActivityDashboardView(APIView):
    permission_classes = [HasAction("dashboard.own_activity")]

    @extend_schema(
        operation_id="dashboards_activity",
        tags=DASHBOARD_TAG,
        summary="Tableau de bord de son activité (EF-52, EF-53, EF-54)",
        description=(
            "Le tableau du rôle de l’utilisateur (`dashboard` choisit parmi ceux d’un compte à "
            "plusieurs rôles, D-69) : secrétaire (EF-52, aujourd’hui), médecin "
            "(EF-53, ses consultations sur la période) ou responsable (EF-54, indicateurs du "
            "§5.9 sur la période, filtre par médecin, évolution sur 12 mois). Chaque indicateur "
            "porte sa formule (EF-55). L’administrateur consulte la santé du système (D-02)."
        ),
        parameters=[ActivityQuerySerializer],
        responses={200: DashboardSerializer, **QUERY_ERRORS},
    )
    def get(self, request: Request) -> Response:
        board = services.activity_dashboard(
            request.user,  # type: ignore[arg-type]
            _query(request, ActivityQuerySerializer),
        )
        return Response(DashboardSerializer(board).data)


class ActivityExportView(APIView):
    permission_classes = [HasAction("dashboard.financial")]
    renderer_classes = [JSONRenderer, CSVRenderer]

    @extend_schema(
        operation_id="dashboards_activity_export",
        tags=DASHBOARD_TAG,
        summary="Export CSV des indicateurs du responsable (EF-54)",
        description=(
            "Les indicateurs du §5.9 pour les mêmes filtres, en CSV (UTF-8, « ; », virgule "
            "décimale). Chaque export est journalisé (EF-57)."
        ),
        parameters=[DashboardQuerySerializer],
        responses={(200, "text/csv"): OpenApiTypes.BINARY, **QUERY_ERRORS},
    )
    def get(self, request: Request) -> HttpResponse:
        content, period = services.kpis_csv(
            request.user,  # type: ignore[arg-type]
            _query(request, DashboardQuerySerializer),
        )
        response = HttpResponse(content, content_type="text/csv; charset=utf-8")
        name = f"indicateurs-{period.start.isoformat()}-{period.end.isoformat()}.csv"
        response["Content-Disposition"] = f'attachment; filename="{name}"'
        response["X-Content-Type-Options"] = "nosniff"
        response["Cache-Control"] = "no-store"
        return response


class SystemHealthView(APIView):
    permission_classes = [HasAction("dashboard.system_health")]

    @extend_schema(
        operation_id="dashboards_system_health",
        tags=DASHBOARD_TAG,
        summary="Santé du système (EF-56)",
        description=(
            "État de l’API, de la base, du cache, du service IA, d’Ollama et du serveur mail "
            "(up, down, unknown), version déployée, date de la dernière sauvegarde. Répond en "
            "moins de 3 s même si des services sont arrêtés."
        ),
        responses={200: SystemHealthSerializer, **ERRORS},
    )
    def get(self, request: Request) -> Response:
        return Response(SystemHealthSerializer(services.system_health()).data)
