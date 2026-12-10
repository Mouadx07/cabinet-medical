"""No-show forecast API (EF-74, M-21, D-65). Thin views: the logic is in `services`.

GET  /api/predictions/noshow?start=&end=&doctor=     per appointment (Médecin, Secrétaire)
GET  /api/predictions/noshow/summary?period=&doctor=  aggregates (Responsable)

A forecast is only shown as « prévision »: nothing here changes an appointment (D-65 (5)).
"""

from typing import Any

from drf_spectacular.utils import extend_schema
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from common.permissions import HasAction
from common.schemas import ErrorSerializer
from predictions import services
from predictions.serializers import (
    NoShowForecastSerializer,
    NoShowQuerySerializer,
    NoShowSummaryQuerySerializer,
    NoShowSummarySerializer,
)

ERRORS = {400: ErrorSerializer, 401: ErrorSerializer, 403: ErrorSerializer}
TAG = ["predictions"]
UNAVAILABLE = (
    "Sans modèle publié (ou artefact manquant, illisible ou modifié) : 200 avec "
    "`{available: false, message: « Prévision indisponible : aucun modèle entraîné. »}`."
)


def _query(request: Request, serializer_class: Any) -> dict[str, Any]:
    serializer = serializer_class(data=request.query_params)
    serializer.is_valid(raise_exception=True)
    return dict(serializer.validated_data)


class NoShowForecastView(APIView):
    permission_classes = [HasAction("prediction.noshow_view")]

    @extend_schema(
        operation_id="predictions_noshow",
        tags=TAG,
        summary="Prévision des absences par rendez-vous (EF-74)",
        description=(
            "Rendez-vous Planifié ou Confirmé de la période, à partir d’aujourd’hui : "
            "probabilité d’absence, niveau (faible, moyen, élevé) et au plus 3 facteurs qui "
            "augmentent le risque. Prévision statistique, jamais un fait ; aucun rendez-vous "
            "n’est modifié. Au plus 42 jours (`calendar_range_too_large`) et 2000 rendez-vous "
            f"(`calendar_too_many_rows`), comme le calendrier (D-48). {UNAVAILABLE}"
        ),
        parameters=[NoShowQuerySerializer],
        responses={200: NoShowForecastSerializer, **ERRORS},
    )
    def get(self, request: Request) -> Response:
        query = _query(request, NoShowQuerySerializer)
        result = services.forecast(query["start"], query["end"], query.get("doctor"))
        return Response(NoShowForecastSerializer(result).data)


class NoShowSummaryView(APIView):
    permission_classes = [HasAction("prediction.noshow_summary")]

    @extend_schema(
        operation_id="predictions_noshow_summary",
        tags=TAG,
        summary="Prévision des absences en agrégats (EF-74)",
        description=(
            "Absences attendues (somme des probabilités) par jour pour les `period` prochains "
            "jours, et absences prévues et constatées par semaine sur la fenêtre de test "
            f"(hors échantillon) ; version, date et AUC du modèle. {UNAVAILABLE}"
        ),
        parameters=[NoShowSummaryQuerySerializer],
        responses={200: NoShowSummarySerializer, **ERRORS},
    )
    def get(self, request: Request) -> Response:
        query = _query(request, NoShowSummaryQuerySerializer)
        result = services.summary(query["period"], query.get("doctor"))
        return Response(NoShowSummarySerializer(result).data)
