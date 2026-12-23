"""Agenda API (EF-25 → EF-32, RG-08 → RG-13, CA-03, D-47, D-48). Cahier §3.2:

- `agenda.view` (Médecin, Secrétaire; Responsable read only):
    GET  /api/appointments                       list, filters, 25 per page (EF-25)
    GET  /api/appointments/calendar              ≤ 42 days, unpaginated, ≤ 2000 rows (D-48)
    GET  /api/appointments/<id>                  one appointment and its history (EF-30)
    GET  /api/agenda/availability                opening hours and busy slots per day (EF-25)
    GET  /api/appointment-types                  active types for booking (EF-26)
    GET  /api/agenda/doctors                     active doctors: filter and booking (EF-25)
- `appointments.manage` (Secrétaire; Médecin on their own agenda — D-08):
    POST  /api/appointments                      book (EF-26, EF-27)
    PATCH /api/appointments/<id>                 move, resize, edit (EF-28)
    POST  /api/appointments/<id>/confirm
    POST  /api/appointments/<id>/cancel          reason required (EF-29)
- `waiting_room.manage` (Médecin, Secrétaire):
    POST  /api/appointments/<id>/arrive          Planifié or Confirmé → Arrivé (§6.7)
    POST  /api/appointments/<id>/call            Arrivé → En consultation (EF-31)
    POST  /api/appointments/<id>/complete        En consultation → Terminé (D-47)
    POST  /api/appointments/<id>/no-show         → Absent, only after the start (RG-12)
    GET|POST /api/appointments/day-closing       EF-32, « Absent » only (D-47)

No DELETE: an appointment is cancelled, never deleted (RG-27).
"""

from datetime import timedelta
from typing import Any, ClassVar

from django.db.models import QuerySet
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework import generics, mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import Role, User
from accounts.serializers import VersionSerializer
from common.errors import BusinessRuleError
from common.permissions import HasAction
from common.schemas import ErrorSerializer
from predictions.services import filter_by_risk
from scheduling import services
from scheduling.filters import AppointmentFilter
from scheduling.models import Appointment
from scheduling.serializers import (
    AgendaAppointmentTypeSerializer,
    AgendaDoctorSerializer,
    AppointmentCalendarQuerySerializer,
    AppointmentConflictErrorSerializer,
    AppointmentCreateSerializer,
    AppointmentDetailSerializer,
    AppointmentSerializer,
    AppointmentUpdateSerializer,
    AvailabilityQuerySerializer,
    AvailabilitySerializer,
    CalendarAppointmentSerializer,
    CancelSerializer,
    DayClosingQuerySerializer,
    DayClosingSerializer,
)
from settings_app.availability import Rules
from settings_app.models import AppointmentType

READ_ERRORS = {401: ErrorSerializer, 403: ErrorSerializer}
QUERY_ERRORS = {**READ_ERRORS, 400: ErrorSerializer}
OBJECT_ERRORS = {**READ_ERRORS, 404: ErrorSerializer}
WRITE_ERRORS = {**OBJECT_ERRORS, 400: ErrorSerializer, 409: AppointmentConflictErrorSerializer}

VIEW = "agenda.view"
MANAGE = "appointments.manage"
WAITING_ROOM = "waiting_room.manage"
NOSHOW_VIEW = "prediction.noshow_view"  # D-65 (6): never the Responsable

RISK_FILTER = (
    " `risk` (`high`, `medium`, `low`) : seulement les rendez-vous Planifié ou Confirmé à partir "
    "d’aujourd’hui dont la prévision d’absence a ce niveau (EF-74, D-68) ; Médecin et Secrétaire, "
    "403 sinon ; sans modèle publié : 400 `forecast_unavailable`."
)

RANGE_TOO_LARGE = "La période demandée dépasse 42 jours."
TOO_MANY_ROWS = "Trop de rendez-vous sur cette période : réduisez-la ou filtrez par médecin."
RANGE_REVERSED = "Le dernier jour doit suivre le premier."


def _query(request: Request, serializer_class: Any) -> dict[str, Any]:
    serializer = serializer_class(data=request.query_params)
    serializer.is_valid(raise_exception=True)
    return dict(serializer.validated_data)


def _checked_range(query: dict[str, Any]) -> None:
    if query["end"] < query["start"]:
        raise BusinessRuleError("invalid_range", RANGE_REVERSED, fields={"end": [RANGE_REVERSED]})
    if (query["end"] - query["start"]).days + 1 > services.CALENDAR_MAX_DAYS:
        raise BusinessRuleError(
            "calendar_range_too_large", RANGE_TOO_LARGE, fields={"end": [RANGE_TOO_LARGE]}
        )


def _transition_schema(summary: str, description: str, request: Any = VersionSerializer) -> Any:
    return extend_schema(
        summary=summary,
        description=description,
        request=request,
        responses={200: AppointmentSerializer, **WRITE_ERRORS},
    )


@extend_schema_view(
    list=extend_schema(
        operation_id="appointments_list",
        summary="Lister les rendez-vous (EF-25)",
        description=(
            "25 par page, triés par début. Filtres : médecin, patient, statut (plusieurs "
            f"possibles), période en jours locaux (`date_from`, `date_to` inclus).{RISK_FILTER}"
        ),
        responses={200: AppointmentSerializer(many=True), **QUERY_ERRORS},
    ),
    retrieve=extend_schema(
        operation_id="appointments_retrieve",
        summary="Consulter un rendez-vous et son historique de statuts (EF-30)",
        responses={200: AppointmentDetailSerializer, **OBJECT_ERRORS},
    ),
)
class AppointmentViewSet(
    mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet[Appointment]
):
    serializer_class = AppointmentSerializer
    filterset_class = AppointmentFilter
    permission_actions: ClassVar[dict[str, str]] = {
        "list": VIEW,
        "retrieve": VIEW,
        "calendar": VIEW,
        "create": MANAGE,
        "partial_update": MANAGE,
        "confirm": MANAGE,
        "cancel": MANAGE,
        "arrive": WAITING_ROOM,
        "call": WAITING_ROOM,
        "complete": WAITING_ROOM,
        "no_show": WAITING_ROOM,
        "day_closing": WAITING_ROOM,
    }

    def get_permissions(self) -> Any:
        """Filtering by risk reads the forecast: it also needs its action (D-65 (6), D-68)."""
        permissions = super().get_permissions()
        if self.action in ("list", "calendar") and "risk" in self.request.query_params:
            return [*permissions, HasAction(NOSHOW_VIEW)()]
        return permissions

    def get_queryset(self) -> QuerySet[Appointment]:
        queryset = Appointment.objects.select_related("patient", "doctor", "type")
        if self.action == "retrieve":
            queryset = queryset.prefetch_related("status_history__changed_by")
        return queryset.order_by("start", "doctor_id")

    def get_serializer_class(self) -> Any:
        return AppointmentDetailSerializer if self.action == "retrieve" else AppointmentSerializer

    def _payload(self, serializer_class: Any, **kwargs: Any) -> dict[str, Any]:
        serializer = serializer_class(data=self.request.data, **kwargs)
        serializer.is_valid(raise_exception=True)
        return dict(serializer.validated_data)

    def _respond(self, appointment: Appointment, code: int = status.HTTP_200_OK) -> Response:
        fresh = self.get_queryset().get(pk=appointment.pk)
        return Response(AppointmentSerializer(fresh).data, status=code)

    @extend_schema(
        operation_id="appointments_create",
        summary="Prendre un rendez-vous (EF-26, EF-27)",
        description=(
            "Statut « Planifié ». Durée par défaut : celle du type. Un médecin ne réserve que "
            "sur son propre agenda. Créneau refusé (chevauchement médecin ou patient — RG-08, "
            "RG-11 —, hors horaires, pause, jour fermé ou congé — RG-09 —, passé ou hors pas "
            "de 5 min — RG-10) : HTTP 409 avec les 3 créneaux libres suivants (`suggestions`). "
            "Début plus d’un an à l’avance (au-delà d’aujourd’hui + 365 jours, D-57) : "
            "HTTP 400 `slot_too_far`."
        ),
        request=AppointmentCreateSerializer,
        responses={201: AppointmentSerializer, **WRITE_ERRORS},
    )
    def create(self, request: Request) -> Response:
        data = self._payload(AppointmentCreateSerializer)
        appointment = services.create_appointment(request.user, **data)
        return self._respond(appointment, status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="appointments_partial_update",
        summary="Déplacer, redimensionner ou modifier un rendez-vous (EF-28)",
        description=(
            "Mêmes contrôles qu’à la création ; le rendez-vous lui-même n’est pas compté comme "
            "occupé. Le patient ne change pas. Refusé (409 `appointment_locked`) pour un "
            "rendez-vous Terminé, Annulé ou Absent (RG-13). `version` obligatoire (RG-26)."
        ),
        request=AppointmentUpdateSerializer,
        responses={200: AppointmentSerializer, **WRITE_ERRORS},
    )
    def partial_update(self, request: Request, pk: Any = None) -> Response:
        appointment = self.get_object()
        data = self._payload(AppointmentUpdateSerializer)
        version = data.pop("version")
        updated = services.update_appointment(request.user, appointment, version, **data)
        return self._respond(updated)

    @_transition_schema("Confirmer un rendez-vous", "Planifié → Confirmé (§6.7).")
    @action(detail=True, methods=["post"])
    def confirm(self, request: Request, pk: Any = None) -> Response:
        version = self._payload(VersionSerializer)["version"]
        return self._respond(services.confirm(request.user, self.get_object(), version))

    @_transition_schema(
        "Annuler un rendez-vous (EF-29)",
        "Depuis Planifié ou Confirmé ; motif obligatoire ; le créneau est libéré aussitôt.",
        CancelSerializer,
    )
    @action(detail=True, methods=["post"])
    def cancel(self, request: Request, pk: Any = None) -> Response:
        appointment = self.get_object()
        data = self._payload(CancelSerializer)
        return self._respond(
            services.cancel(request.user, appointment, data["version"], data["reason"])
        )

    @_transition_schema(
        "Marquer le patient arrivé (EF-31)",
        "Confirmé → Arrivé ; un rendez-vous Planifié est confirmé au passage (deux transitions "
        "enregistrées, §6.7).",
    )
    @action(detail=True, methods=["post"])
    def arrive(self, request: Request, pk: Any = None) -> Response:
        version = self._payload(VersionSerializer)["version"]
        return self._respond(services.arrive(request.user, self.get_object(), version))

    @_transition_schema("Appeler le patient (EF-31)", "Arrivé → En consultation.")
    @action(detail=True, methods=["post"])
    def call(self, request: Request, pk: Any = None) -> Response:
        version = self._payload(VersionSerializer)["version"]
        return self._respond(services.call(request.user, self.get_object(), version))

    @_transition_schema(
        "Terminer un rendez-vous",
        "En consultation → Terminé : seule façon d’obtenir « Terminé » (D-47).",
    )
    @action(detail=True, methods=["post"])
    def complete(self, request: Request, pk: Any = None) -> Response:
        version = self._payload(VersionSerializer)["version"]
        return self._respond(services.complete(request.user, self.get_object(), version))

    @_transition_schema(
        "Marquer le patient absent",
        "Depuis Planifié ou Confirmé, seulement après l’heure de début (RG-12).",
    )
    @action(detail=True, methods=["post"], url_path="no-show")
    def no_show(self, request: Request, pk: Any = None) -> Response:
        version = self._payload(VersionSerializer)["version"]
        return self._respond(services.mark_no_show(request.user, self.get_object(), version))

    @extend_schema(
        operation_id="appointments_calendar",
        summary="Rendez-vous d’une période pour le calendrier (EF-25, D-48)",
        description=(
            "Sans pagination (exception documentée à D-05) : au plus 42 jours "
            "(`calendar_range_too_large`) et 2000 rendez-vous (`calendar_too_many_rows`). "
            "Pour le médecin et la secrétaire (salle d’attente et facturation, §3.2) : "
            "`consultation` et `invoice` (dernière facture ni annulée ni archivée), "
            f"pour la salle d’attente (EF-31, D-54).{RISK_FILTER}"
        ),
        parameters=[AppointmentCalendarQuerySerializer],
        responses={200: CalendarAppointmentSerializer(many=True), **QUERY_ERRORS},
    )
    @action(detail=False, methods=["get"], pagination_class=None, filterset_class=None)
    def calendar(self, request: Request) -> Response:
        query = _query(request, AppointmentCalendarQuerySerializer)
        _checked_range(query)
        queryset = services.calendar_queryset(query["start"], query["end"], query.get("doctor"))
        if "risk" in query:
            queryset = filter_by_risk(queryset, query["risk"])
        rows = services.calendar_rows(queryset, services.CALENDAR_MAX_ROWS + 1)
        if len(rows) > services.CALENDAR_MAX_ROWS:
            raise BusinessRuleError("calendar_too_many_rows", TOO_MANY_ROWS)
        return Response(
            CalendarAppointmentSerializer(rows, many=True, context={"request": request}).data
        )

    @extend_schema(
        methods=["GET"],
        operation_id="appointments_day_closing_list",
        summary="Rendez-vous à clôturer (EF-32)",
        description="Rendez-vous du jour (aujourd’hui par défaut) encore « Confirmé ».",
        parameters=[DayClosingQuerySerializer],
        responses={200: AppointmentSerializer(many=True), **QUERY_ERRORS},
    )
    @extend_schema(
        methods=["POST"],
        operation_id="appointments_day_closing",
        summary="Clôturer la journée (EF-32, D-47)",
        description=(
            "Marque « Absent » chaque rendez-vous listé, tout ou rien. « Terminé » ne "
            "s’obtient que par la consultation (D-47)."
        ),
        request=DayClosingSerializer,
        responses={200: AppointmentSerializer(many=True), **WRITE_ERRORS},
    )
    @action(
        detail=False,
        methods=["get", "post"],
        url_path="day-closing",
        pagination_class=None,
        filterset_class=None,
    )
    def day_closing(self, request: Request) -> Response:
        if request.method == "GET":
            query = _query(request, DayClosingQuerySerializer)
            day = query.get("date") or timezone.localdate()
            rows = services.day_closing_list(day, query.get("doctor"))
            return Response(AppointmentSerializer(rows, many=True).data)
        items = self._payload(DayClosingSerializer)["items"]
        pairs = [(get_object_or_404(Appointment, pk=item["id"]), item["version"]) for item in items]
        closed = services.close_day(request.user, pairs)
        fresh = self.get_queryset().filter(pk__in=[a.pk for a in closed])
        return Response(AppointmentSerializer(fresh, many=True).data)


class AvailabilityView(APIView):
    permission_classes = [HasAction(VIEW)]

    @extend_schema(
        operation_id="agenda_availability",
        summary="Disponibilités d’un médecin (EF-25)",
        description=(
            "Pour chaque jour (au plus 42) : créneaux d’ouverture hors pause, ou le motif de "
            "fermeture (jour férié, fermeture, congé, jour non ouvré), et les rendez-vous non "
            "annulés du médecin (début et fin seulement). Les autres créneaux sont grisés."
        ),
        parameters=[AvailabilityQuerySerializer],
        responses={200: AvailabilitySerializer, **QUERY_ERRORS},
    )
    def get(self, request: Request) -> Response:
        query = _query(request, AvailabilityQuerySerializer)
        _checked_range(query)
        doctor, first, last = query["doctor"], query["start"], query["end"]
        # ENF-11 (T-58): closures, opening hours and appointments read once for the range.
        rules = Rules.load(doctor, first, last)
        busy = services.busy_intervals(
            doctor, services.day_bounds(first)[0], services.day_bounds(last)[1]
        )
        days = []
        # Count the days instead of stepping past the end: 31/12/9999 has no next day (A-02).
        for offset in range((last - first).days + 1):
            day = first + timedelta(days=offset)
            intervals, reason = rules.open_intervals(doctor, day)
            start, end = services.day_bounds(day)
            days.append(
                {
                    "date": day,
                    "open": [{"start": s, "end": e} for s, e in intervals],
                    "closed_reason": str(reason) if reason else None,
                    "busy": [{"start": s, "end": e} for s, e in busy if s < end and e > start],
                }
            )
        return Response(AvailabilitySerializer({"days": days}).data)


@extend_schema_view(
    get=extend_schema(
        operation_id="appointment_types_list",
        summary="Types de rendez-vous proposés à la réservation (EF-26)",
        description=(
            "Types actifs seulement, avec leur durée par défaut. Modification : Paramètres."
        ),
        responses={200: AgendaAppointmentTypeSerializer(many=True), **READ_ERRORS},
    )
)
class AgendaAppointmentTypeListView(generics.ListAPIView[AppointmentType]):
    permission_classes = [HasAction(VIEW)]
    serializer_class = AgendaAppointmentTypeSerializer
    filterset_class = None

    def get_queryset(self) -> QuerySet[AppointmentType]:
        return AppointmentType.objects.filter(is_active=True).order_by("label")


@extend_schema_view(
    get=extend_schema(
        operation_id="agenda_doctors_list",
        summary="Médecins de l’agenda (EF-25, EF-26)",
        description=(
            "Médecins actifs, triés par nom, 25 par page (D-05) : filtre de l’agenda et "
            "champ « Médecin » de la prise de rendez-vous. Identifiant et nom seulement."
        ),
        responses={200: AgendaDoctorSerializer(many=True), **READ_ERRORS},
    )
)
class AgendaDoctorListView(generics.ListAPIView[User]):
    permission_classes = [HasAction(VIEW)]
    serializer_class = AgendaDoctorSerializer
    filterset_class = None

    def get_queryset(self) -> QuerySet[User]:
        return User.objects.filter(roles__contains=[Role.MEDECIN], is_active=True).order_by(
            "last_name", "first_name", "email"
        )
