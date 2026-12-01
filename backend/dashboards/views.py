"""Launcher "Aujourd’hui" cards and systray notifications (T-13, D-04, D-42)."""

from drf_spectacular.utils import extend_schema
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from common.permissions import HasAction
from common.schemas import ErrorSerializer
from dashboards import services
from dashboards.serializers import HomeSerializer, NotificationsSerializer

ERRORS = {401: ErrorSerializer, 403: ErrorSerializer}
TAG = ["home"]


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
