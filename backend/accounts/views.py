"""Account administration API (EF-08 → EF-11, D-14, D-39, D-40). Admin only (§3.2).

GET  /api/users                     list, search, filters (EF-11)
POST /api/users                     create with a temporary password (EF-08, D-39)
GET  /api/users/<id>                one account
PATCH /api/users/<id>               e-mail, names, phone (version-checked)
POST /api/users/<id>/roles          change the roles (EF-10, D-69)
POST /api/users/<id>/deactivate     deactivate and revoke tokens (EF-09, RG-02)
POST /api/users/<id>/reactivate     undo a deactivation (D-40)
POST /api/users/<id>/unlock         end a lockout (RG-01)
"""

from typing import Any, ClassVar

from django.db.models import QuerySet
from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.request import Request
from rest_framework.response import Response

from accounts import services
from accounts.filters import UserFilter
from accounts.models import User
from accounts.serializers import (
    RolesChangeSerializer,
    UserCreateSerializer,
    UserSerializer,
    UserUpdateSerializer,
    VersionSerializer,
)
from common.schemas import ErrorSerializer, StaleVersionErrorSerializer

READ_ERRORS = {401: ErrorSerializer, 403: ErrorSerializer}
OBJECT_ERRORS = {**READ_ERRORS, 404: ErrorSerializer}
WRITE_ERRORS = {**OBJECT_ERRORS, 400: ErrorSerializer, 409: StaleVersionErrorSerializer}

MANAGE = "accounts.manage"


def _status_action(summary: str, description: str, request: Any = VersionSerializer) -> Any:
    return extend_schema(
        summary=summary,
        description=description,
        request=request,
        responses={200: UserSerializer, **WRITE_ERRORS},
    )


@extend_schema_view(
    list=extend_schema(
        operation_id="users_list",
        summary="Lister les comptes (EF-11)",
        responses={200: UserSerializer(many=True), **READ_ERRORS},
    ),
    retrieve=extend_schema(
        operation_id="users_retrieve",
        summary="Consulter un compte",
        responses={200: UserSerializer, **OBJECT_ERRORS},
    ),
)
class UserViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet[User]):
    serializer_class = UserSerializer
    filterset_class = UserFilter
    permission_actions: ClassVar[dict[str, str]] = {
        "list": MANAGE,
        "retrieve": MANAGE,
        "create": MANAGE,
        "partial_update": MANAGE,
        "change_roles": MANAGE,
        "deactivate": MANAGE,
        "reactivate": MANAGE,
        "unlock": MANAGE,
    }

    def get_queryset(self) -> QuerySet[User]:
        return User.objects.order_by("last_name", "first_name", "email")

    def _payload(self, serializer_class: Any, **kwargs: Any) -> dict[str, Any]:
        serializer = serializer_class(data=self.request.data, **kwargs)
        serializer.is_valid(raise_exception=True)
        return dict(serializer.validated_data)

    def _respond(self, user: User, code: int = status.HTTP_200_OK) -> Response:
        return Response(UserSerializer(user).data, status=code)

    @extend_schema(
        operation_id="users_create",
        summary="Créer un compte (EF-08)",
        description=(
            "Le mot de passe provisoire est saisi par l’administrateur (D-39) et doit respecter "
            "RG-03 ; il n’est jamais renvoyé. L’utilisateur devra le changer."
        ),
        request=UserCreateSerializer,
        responses={201: UserSerializer, **READ_ERRORS, 400: ErrorSerializer},
    )
    def create(self, request: Request) -> Response:
        data = self._payload(UserCreateSerializer)
        user = services.create_user(request.user, **data)  # type: ignore[arg-type]
        return self._respond(user, status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="users_partial_update",
        summary="Modifier un compte",
        request=UserUpdateSerializer,
        responses={200: UserSerializer, **WRITE_ERRORS},
    )
    def partial_update(self, request: Request, pk: Any = None) -> Response:
        user = self.get_object()
        data = self._payload(UserUpdateSerializer, partial=True)
        version = data.pop("version")
        return self._respond(services.update_user(request.user, user, version, **data))  # type: ignore[arg-type]

    @_status_action(
        "Changer les rôles (EF-10)",
        "Appliqué dès la requête suivante, audité avec les anciens et les nouveaux rôles ; les "
        "jetons de rafraîchissement sont révoqués (D-69). Refusé pour son propre compte, et si "
        "le cabinet perdait son dernier administrateur ou Responsable actif (D-14, D-69).",
        RolesChangeSerializer,
    )
    @action(detail=True, methods=["post"], url_path="roles")
    def change_roles(self, request: Request, pk: Any = None) -> Response:
        user = self.get_object()
        data = self._payload(RolesChangeSerializer)
        return self._respond(
            services.change_roles(request.user, user, data["version"], data["roles"])  # type: ignore[arg-type]
        )

    @_status_action(
        "Désactiver un compte (EF-09)",
        "Effet immédiat : les jetons sont révoqués (RG-02). Refusé pour son propre compte et "
        "pour le dernier administrateur ou Responsable actif (RG-04, D-14, D-69).",
    )
    @action(detail=True, methods=["post"])
    def deactivate(self, request: Request, pk: Any = None) -> Response:
        user = self.get_object()
        version = self._payload(VersionSerializer)["version"]
        return self._respond(services.deactivate_user(request.user, user, version))  # type: ignore[arg-type]

    @_status_action(
        "Réactiver un compte (D-40)",
        "Annule une désactivation ; les jetons révoqués le restent.",
    )
    @action(detail=True, methods=["post"])
    def reactivate(self, request: Request, pk: Any = None) -> Response:
        user = self.get_object()
        version = self._payload(VersionSerializer)["version"]
        return self._respond(services.reactivate_user(request.user, user, version))  # type: ignore[arg-type]

    @_status_action(
        "Déverrouiller un compte",
        "Met fin au verrouillage (RG-01) et remet à zéro le compteur d’échecs.",
    )
    @action(detail=True, methods=["post"])
    def unlock(self, request: Request, pk: Any = None) -> Response:
        user = self.get_object()
        version = self._payload(VersionSerializer)["version"]
        return self._respond(services.unlock_user(request.user, user, version))  # type: ignore[arg-type]
