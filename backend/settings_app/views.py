"""Clinic settings API (EF-45, EF-60 → EF-62, D-09). Responsable only (§3.2 « Gérer actes,
tarifs, horaires, congés, en-tête des documents », action `settings.manage`).

GET   /api/settings/clinic                    clinic header (EF-62)
PATCH /api/settings/clinic                    multipart: fields, logo (version-checked)
GET   /api/settings/opening-hours             the 7 weekdays (EF-60)
PUT   /api/settings/opening-hours             the 7 weekdays at once (version per day)
GET   /api/settings/closures                  holidays, closures, leaves (EF-60)
POST  /api/settings/closures                  add one
GET   /api/settings/closures/<id>             one closure
PATCH /api/settings/closures/<id>             change it (version-checked)
POST  /api/settings/closures/<id>/cancel      cancel it (RG-27: never deleted)
GET|POST /api/settings/appointment-types      types with default durations (EF-61)
GET|PATCH /api/settings/appointment-types/<id>
GET|POST /api/settings/acts                   act catalog (EF-45)
GET|PATCH|DELETE /api/settings/acts/<id>      DELETE only if the act was never used
GET|POST /api/settings/reimbursement-rules     AMO rules per act and organism (EF-64, D-60)
GET|PATCH /api/settings/reimbursement-rules/<id>  PATCH also (de)activates; never deleted
GET   /api/settings/doctors                   doctors with INPE, signature, stamp (D-09)
GET   /api/settings/doctors/<id>              one doctor, images as data URLs
PATCH /api/settings/doctors/<id>              multipart: INPE, signature, stamp

Read access for other roles (appointment types in the agenda, acts in billing) is added by
the tasks that need it, under their own matrix actions.
"""

from typing import Any, ClassVar

from django.db.models import QuerySet
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import User
from accounts.serializers import VersionSerializer
from common.schemas import ErrorSerializer, StaleVersionErrorSerializer
from settings_app import services
from settings_app.filters import (
    ActFilter,
    AppointmentTypeFilter,
    ClosureFilter,
    DoctorFilter,
    ReimbursementRuleFilter,
)
from settings_app.models import Act, AppointmentType, Closure, ReimbursementRule
from settings_app.serializers import (
    ActSerializer,
    ActWriteSerializer,
    AppointmentTypeSerializer,
    AppointmentTypeWriteSerializer,
    ClinicSettingsSerializer,
    ClinicSettingsUpdateSerializer,
    ClosureSerializer,
    ClosureWriteSerializer,
    DoctorDetailSerializer,
    DoctorProfileWriteSerializer,
    DoctorSerializer,
    OpeningHoursSerializer,
    OpeningWeekWriteSerializer,
    ReimbursementRuleSerializer,
    ReimbursementRuleWriteSerializer,
)

MANAGE = "settings.manage"

READ_ERRORS = {401: ErrorSerializer, 403: ErrorSerializer}
OBJECT_ERRORS = {**READ_ERRORS, 404: ErrorSerializer}
CREATE_ERRORS = {**READ_ERRORS, 400: ErrorSerializer}
WRITE_ERRORS = {**OBJECT_ERRORS, 400: ErrorSerializer, 409: StaleVersionErrorSerializer}


def _payload(request: Request, serializer_class: Any, **kwargs: Any) -> dict[str, Any]:
    serializer = serializer_class(data=request.data, context={"request": request}, **kwargs)
    serializer.is_valid(raise_exception=True)
    return dict(serializer.validated_data)


class _ManageAll:
    """Every action of the view is `settings.manage`."""

    permission_actions: ClassVar[dict[str, str]] = {
        name: MANAGE
        for name in (
            "get",
            "put",
            "patch",
            "list",
            "retrieve",
            "create",
            "partial_update",
            "destroy",
            "cancel",
        )
    }


class ClinicSettingsView(_ManageAll, APIView):
    parser_classes = [MultiPartParser]

    @extend_schema(
        operation_id="settings_clinic_retrieve",
        summary="Consulter l’en-tête du cabinet (EF-62)",
        responses={200: ClinicSettingsSerializer, **READ_ERRORS},
    )
    def get(self, request: Request) -> Response:
        return Response(ClinicSettingsSerializer(services.get_clinic()).data)

    @extend_schema(
        operation_id="settings_clinic_partial_update",
        summary="Modifier l’en-tête du cabinet (EF-62)",
        description=(
            "Formulaire multipart. Logo PNG ou JPEG de 1 Mo au plus, reconnu par son contenu ; "
            "`remove_logo` le retire. `version` est obligatoire (RG-26)."
        ),
        request={"multipart/form-data": ClinicSettingsUpdateSerializer},
        responses={200: ClinicSettingsSerializer, **WRITE_ERRORS},
    )
    def patch(self, request: Request) -> Response:
        data = _payload(request, ClinicSettingsUpdateSerializer)
        version = data.pop("version")
        clinic = services.update_clinic(request.user, version, **data)  # type: ignore[arg-type]
        return Response(ClinicSettingsSerializer(clinic).data)


class OpeningHoursView(_ManageAll, APIView):
    @extend_schema(
        operation_id="settings_opening_hours_list",
        summary="Consulter les horaires d’ouverture (EF-60)",
        responses={200: OpeningHoursSerializer(many=True), **READ_ERRORS},
    )
    def get(self, request: Request) -> Response:
        return Response(OpeningHoursSerializer(services.week(), many=True).data)

    @extend_schema(
        operation_id="settings_opening_hours_update",
        summary="Enregistrer les horaires de la semaine (EF-60)",
        description=(
            "Les 7 jours en une fois, tout ou rien. Un jour ouvert a une heure de fin après "
            "l’heure de début ; la pause, facultative, se situe entre les deux. Chaque jour "
            "porte sa `version` (RG-26). Erreurs de champ : `days.<index>.<champ>`."
        ),
        request=OpeningWeekWriteSerializer,
        responses={200: OpeningHoursSerializer(many=True), **WRITE_ERRORS},
    )
    def put(self, request: Request) -> Response:
        data = _payload(request, OpeningWeekWriteSerializer)
        days = services.update_week(request.user, data["days"])  # type: ignore[arg-type]
        return Response(OpeningHoursSerializer(days, many=True).data)


@extend_schema_view(
    list=extend_schema(
        operation_id="settings_closures_list",
        summary="Lister les jours fériés, fermetures et congés (EF-60)",
        responses={200: ClosureSerializer(many=True), **READ_ERRORS},
    ),
    retrieve=extend_schema(
        operation_id="settings_closures_retrieve",
        summary="Consulter une fermeture",
        responses={200: ClosureSerializer, **OBJECT_ERRORS},
    ),
)
class ClosureViewSet(
    _ManageAll, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet[Closure]
):
    serializer_class = ClosureSerializer
    filterset_class = ClosureFilter

    def get_queryset(self) -> QuerySet[Closure]:
        return Closure.objects.select_related("doctor").order_by("start_date", "end_date", "id")

    @extend_schema(
        operation_id="settings_closures_create",
        summary="Ajouter un jour férié, une fermeture ou un congé (EF-60)",
        description="Sans médecin : tout le cabinet. Un congé nomme toujours son médecin.",
        request=ClosureWriteSerializer,
        responses={201: ClosureSerializer, **CREATE_ERRORS},
    )
    def create(self, request: Request) -> Response:
        data = _payload(request, ClosureWriteSerializer)
        data.pop("version", None)
        closure = services.create_closure(request.user, **data)  # type: ignore[arg-type]
        return Response(ClosureSerializer(closure).data, status=status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="settings_closures_partial_update",
        summary="Modifier une fermeture",
        request=ClosureWriteSerializer,
        responses={200: ClosureSerializer, **WRITE_ERRORS},
    )
    def partial_update(self, request: Request, pk: Any = None) -> Response:
        closure = self.get_object()
        data = _payload(request, ClosureWriteSerializer, instance=closure, partial=True)
        version = data.pop("version")
        closure = services.update_closure(request.user, closure, version, **data)  # type: ignore[arg-type]
        return Response(ClosureSerializer(closure).data)

    @extend_schema(
        operation_id="settings_closures_cancel",
        summary="Annuler une fermeture",
        description="La fermeture reste dans l’historique, marquée annulée (RG-27).",
        request=VersionSerializer,
        responses={200: ClosureSerializer, **WRITE_ERRORS},
    )
    @action(detail=True, methods=["post"])
    def cancel(self, request: Request, pk: Any = None) -> Response:
        closure = self.get_object()
        version = _payload(request, VersionSerializer)["version"]
        closure = services.cancel_closure(request.user, closure, version)  # type: ignore[arg-type]
        return Response(ClosureSerializer(closure).data)


@extend_schema_view(
    list=extend_schema(
        operation_id="settings_appointment_types_list",
        summary="Lister les types de rendez-vous (EF-61)",
        responses={200: AppointmentTypeSerializer(many=True), **READ_ERRORS},
    ),
    retrieve=extend_schema(
        operation_id="settings_appointment_types_retrieve",
        summary="Consulter un type de rendez-vous",
        responses={200: AppointmentTypeSerializer, **OBJECT_ERRORS},
    ),
)
class AppointmentTypeViewSet(
    _ManageAll,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet[AppointmentType],
):
    serializer_class = AppointmentTypeSerializer
    filterset_class = AppointmentTypeFilter

    def get_queryset(self) -> QuerySet[AppointmentType]:
        return AppointmentType.objects.select_related("default_act").order_by("label")

    @extend_schema(
        operation_id="settings_appointment_types_create",
        summary="Créer un type de rendez-vous (EF-61)",
        description="Durée par défaut de 5 à 120 min, par pas de 5 min (RG-10).",
        request=AppointmentTypeWriteSerializer,
        responses={201: AppointmentTypeSerializer, **CREATE_ERRORS},
    )
    def create(self, request: Request) -> Response:
        data = _payload(request, AppointmentTypeWriteSerializer)
        data.pop("version", None)
        created = services.create_appointment_type(request.user, **data)  # type: ignore[arg-type]
        return Response(AppointmentTypeSerializer(created).data, status=status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="settings_appointment_types_partial_update",
        summary="Modifier ou désactiver un type de rendez-vous",
        request=AppointmentTypeWriteSerializer,
        responses={200: AppointmentTypeSerializer, **WRITE_ERRORS},
    )
    def partial_update(self, request: Request, pk: Any = None) -> Response:
        current = self.get_object()
        data = _payload(request, AppointmentTypeWriteSerializer, instance=current, partial=True)
        version = data.pop("version")
        updated = services.update_appointment_type(request.user, current, version, **data)  # type: ignore[arg-type]
        return Response(AppointmentTypeSerializer(updated).data)


@extend_schema_view(
    list=extend_schema(
        operation_id="settings_acts_list",
        summary="Lister le catalogue d’actes (EF-45)",
        responses={200: ActSerializer(many=True), **READ_ERRORS},
    ),
    retrieve=extend_schema(
        operation_id="settings_acts_retrieve",
        summary="Consulter un acte",
        responses={200: ActSerializer, **OBJECT_ERRORS},
    ),
)
class ActViewSet(
    _ManageAll, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet[Act]
):
    serializer_class = ActSerializer
    filterset_class = ActFilter

    def get_queryset(self) -> QuerySet[Act]:
        return Act.objects.order_by("code")

    @extend_schema(
        operation_id="settings_acts_create",
        summary="Créer un acte (EF-45)",
        description="Code unique (mis en majuscules), tarif en MAD ≥ 0.",
        request=ActWriteSerializer,
        responses={201: ActSerializer, **CREATE_ERRORS},
    )
    def create(self, request: Request) -> Response:
        data = _payload(request, ActWriteSerializer)
        data.pop("version", None)
        act = services.create_act(request.user, **data)  # type: ignore[arg-type]
        return Response(ActSerializer(act).data, status=status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="settings_acts_partial_update",
        summary="Modifier, activer ou désactiver un acte (EF-45)",
        request=ActWriteSerializer,
        responses={200: ActSerializer, **WRITE_ERRORS},
    )
    def partial_update(self, request: Request, pk: Any = None) -> Response:
        act = self.get_object()
        data = _payload(request, ActWriteSerializer, instance=act, partial=True)
        version = data.pop("version")
        act = services.update_act(request.user, act, version, **data)  # type: ignore[arg-type]
        return Response(ActSerializer(act).data)

    @extend_schema(
        operation_id="settings_acts_destroy",
        summary="Supprimer un acte jamais utilisé (EF-45)",
        description="Un acte déjà utilisé est refusé (409 `act_in_use`) : désactivez-le.",
        responses={204: None, **OBJECT_ERRORS, 409: ErrorSerializer},
    )
    def destroy(self, request: Request, pk: Any = None) -> Response:
        services.delete_act(request.user, self.get_object())  # type: ignore[arg-type]
        return Response(status=status.HTTP_204_NO_CONTENT)


@extend_schema_view(
    list=extend_schema(
        operation_id="settings_reimbursement_rules_list",
        summary="Lister les règles de remboursement AMO (EF-64)",
        description="Triées par code d’acte puis organisme, 25 par page.",
        responses={200: ReimbursementRuleSerializer(many=True), **READ_ERRORS},
    ),
    retrieve=extend_schema(
        operation_id="settings_reimbursement_rules_retrieve",
        summary="Consulter une règle de remboursement",
        responses={200: ReimbursementRuleSerializer, **OBJECT_ERRORS},
    ),
)
class ReimbursementRuleViewSet(
    _ManageAll,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet[ReimbursementRule],
):
    serializer_class = ReimbursementRuleSerializer
    filterset_class = ReimbursementRuleFilter

    def get_queryset(self) -> QuerySet[ReimbursementRule]:
        return ReimbursementRule.objects.select_related("act").order_by(
            "act__code", "organism", "id"
        )

    @extend_schema(
        operation_id="settings_reimbursement_rules_create",
        summary="Créer une règle de remboursement (EF-64, D-60)",
        description=(
            "Une règle par acte et par organisme (400 sinon) : base en MAD ≥ 0, taux et taux "
            "ALD entre 0 et 100 %, case « À vérifier auprès de l’ANAM »."
        ),
        request=ReimbursementRuleWriteSerializer,
        responses={201: ReimbursementRuleSerializer, **CREATE_ERRORS},
    )
    def create(self, request: Request) -> Response:
        data = _payload(request, ReimbursementRuleWriteSerializer)
        data.pop("version", None)
        rule = services.create_rule(request.user, **data)  # type: ignore[arg-type]
        return Response(ReimbursementRuleSerializer(rule).data, status=status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="settings_reimbursement_rules_partial_update",
        summary="Modifier, activer ou désactiver une règle de remboursement (EF-64)",
        request=ReimbursementRuleWriteSerializer,
        responses={200: ReimbursementRuleSerializer, **WRITE_ERRORS},
    )
    def partial_update(self, request: Request, pk: Any = None) -> Response:
        rule = self.get_object()
        data = _payload(request, ReimbursementRuleWriteSerializer, instance=rule, partial=True)
        version = data.pop("version")
        rule = services.update_rule(request.user, rule, version, **data)  # type: ignore[arg-type]
        return Response(ReimbursementRuleSerializer(rule).data)


@extend_schema_view(
    list=extend_schema(
        operation_id="settings_doctors_list",
        summary="Lister les médecins et leur profil (D-09)",
        responses={200: DoctorSerializer(many=True), **READ_ERRORS},
    ),
    retrieve=extend_schema(
        operation_id="settings_doctors_retrieve",
        summary="Consulter le profil d’un médecin (EF-62)",
        responses={200: DoctorDetailSerializer, **OBJECT_ERRORS},
    ),
)
class DoctorViewSet(
    _ManageAll, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet[User]
):
    serializer_class = DoctorSerializer
    filterset_class = DoctorFilter

    def get_queryset(self) -> QuerySet[User]:
        return services.doctors()

    def get_serializer_class(self) -> Any:
        return DoctorDetailSerializer if self.action != "list" else DoctorSerializer

    def get_parsers(self) -> Any:
        # Parsers are chosen before `action` is set: the profile save is the only PATCH.
        if getattr(getattr(self, "request", None), "method", None) == "PATCH":
            return [MultiPartParser()]
        return super().get_parsers()

    @extend_schema(
        operation_id="settings_doctors_partial_update",
        summary="Enregistrer l’INPE, la signature et le cachet d’un médecin (D-09, EF-62)",
        description=(
            "Formulaire multipart. Crée le profil au premier enregistrement ; ensuite `version` "
            "est obligatoire (RG-26). Images PNG ou JPEG de 1 Mo au plus ; `remove_signature` "
            "et `remove_stamp` les retirent."
        ),
        request={"multipart/form-data": DoctorProfileWriteSerializer},
        responses={200: DoctorDetailSerializer, **WRITE_ERRORS},
    )
    def partial_update(self, request: Request, pk: Any = None) -> Response:
        doctor = get_object_or_404(self.get_queryset(), pk=pk)
        data = _payload(request, DoctorProfileWriteSerializer)
        version = data.pop("version", None)
        services.save_doctor_profile(request.user, doctor, version, **data)  # type: ignore[arg-type]
        doctor = get_object_or_404(self.get_queryset(), pk=pk)
        return Response(DoctorDetailSerializer(doctor).data)
