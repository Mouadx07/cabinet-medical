"""Authentication API (EF-01 → EF-07, D-17, D-19, D-20, D-22, D-43, ADR-0004).

POST /api/auth/login                    access token in the body, refresh in the cookie
POST /api/auth/refresh                  cookie + D-20 check; rotates the refresh token
POST /api/auth/logout                   cookie + D-20 check; revokes it (public, D-43)
GET  /api/auth/me                       the connected user (allowed during D-19)
PATCH /api/auth/me/preferences          the user's own theme (EF-72)
POST /api/auth/change-password          the way out of a forced change (D-19)
POST /api/auth/password-reset           e-mail with a 30-min single-use link (EF-06)
POST /api/auth/password-reset/confirm   new password from that link
"""

from typing import Any

from django.conf import settings
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts import auth_services, services
from accounts.auth_serializers import (
    ChangePasswordSerializer,
    LoginSerializer,
    MeSerializer,
    PasswordResetConfirmSerializer,
    PasswordResetSerializer,
    PreferencesSerializer,
    SessionSerializer,
)
from accounts.throttles import LoginThrottle
from common.permissions import CookieCsrfGuard, HasAction, PublicEndpoint, SelfServiceEndpoint
from common.schemas import ErrorSerializer

TAG = ["auth"]
ERROR_400 = OpenApiResponse(ErrorSerializer, description="validation_error")
ERROR_401 = OpenApiResponse(ErrorSerializer, description="invalid_credentials / session_expired")
ERROR_401_AUTH = OpenApiResponse(ErrorSerializer, description="not_authenticated")
ERROR_403_CSRF = OpenApiResponse(ErrorSerializer, description="csrf_failed (D-20)")
ERROR_429 = OpenApiResponse(ErrorSerializer, description="throttled (ENF-05)")
COOKIE_NOTE = (
    "Le jeton de rafraîchissement est posé dans le cookie `medicab_refresh` "
    "(HttpOnly, Secure, SameSite=Strict, Path=/api/auth) ; il n’apparaît jamais dans le corps."
)
CSRF_NOTE = (
    "Exige l’en-tête `X-Requested-With: MediCAB` et un en-tête `Origin` égal à l’origine "
    "de l’application (D-20)."
)


def _session_response(session: auth_services.Session) -> Response:
    body = SessionSerializer(
        {
            "access": session.access,
            "access_expires_at": session.access_expires_at,
            "session_expires_at": session.session_expires_at,
            "user": session.user,
        }
    ).data
    response = Response(body, status=status.HTTP_200_OK)
    response.set_cookie(
        settings.AUTH_REFRESH_COOKIE,
        session.refresh,
        max_age=auth_services.cookie_max_age(session),
        path=settings.AUTH_COOKIE_PATH,
        secure=True,
        httponly=True,
        samesite="Strict",
    )
    return response


def _refresh_cookie(request: Request) -> str | None:
    return request.COOKIES.get(settings.AUTH_REFRESH_COOKIE)


def _clear_cookie(response: Response) -> Response:
    # Not delete_cookie(): its Set-Cookie drops Secure and HttpOnly (ENF-04, T-48).
    response.set_cookie(
        settings.AUTH_REFRESH_COOKIE,
        "",
        max_age=0,
        expires="Thu, 01 Jan 1970 00:00:00 GMT",
        path=settings.AUTH_COOKIE_PATH,
        secure=True,
        httponly=True,
        samesite="Strict",
    )
    return response


class _PublicAuthView(APIView):
    """No bearer authentication: a stale access token must not block login or refresh."""

    authentication_classes: list[Any] = []
    permission_classes = [PublicEndpoint]

    def get_authenticate_header(self, request: Request) -> str:
        # Without an authenticator DRF would turn our 401s into 403s (EF-02, EF-04).
        return 'Bearer realm="api"'


class LoginView(_PublicAuthView):
    throttle_classes = [LoginThrottle]

    @extend_schema(
        operation_id="auth_login",
        tags=TAG,
        summary="Se connecter (EF-01)",
        description=(
            "Message unique « E-mail ou mot de passe incorrect. » pour un e-mail inconnu, un "
            "mauvais mot de passe, un compte verrouillé ou désactivé (EF-02). " + COOKIE_NOTE
        ),
        request=LoginSerializer,
        responses={200: SessionSerializer, 400: ERROR_400, 401: ERROR_401, 429: ERROR_429},
    )
    def post(self, request: Request) -> Response:
        serializer = LoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        session = auth_services.login(request._request, data["email"], data["password"])
        return _session_response(session)


class RefreshView(_PublicAuthView):
    permission_classes = [PublicEndpoint, CookieCsrfGuard]

    @extend_schema(
        operation_id="auth_refresh",
        tags=TAG,
        summary="Renouveler la session (EF-04)",
        description=(
            "Glissante de 30 min, 12 h au plus ; le cookie est remplacé à chaque appel. "
            + CSRF_NOTE
        ),
        request=None,
        responses={200: SessionSerializer, 401: ERROR_401, 403: ERROR_403_CSRF},
    )
    def post(self, request: Request) -> Response:
        return _session_response(auth_services.refresh(_refresh_cookie(request)))


class LogoutView(_PublicAuthView):
    permission_classes = [PublicEndpoint, CookieCsrfGuard]

    @extend_schema(
        operation_id="auth_logout",
        tags=TAG,
        summary="Se déconnecter (EF-05)",
        description="Révoque le jeton de rafraîchissement et efface le cookie. " + CSRF_NOTE,
        request=None,
        responses={204: None, 403: ERROR_403_CSRF},
    )
    def post(self, request: Request) -> Response:
        auth_services.logout(_refresh_cookie(request))
        return _clear_cookie(Response(status=status.HTTP_204_NO_CONTENT))


class MeView(APIView):
    permission_classes = [SelfServiceEndpoint]

    @extend_schema(
        operation_id="auth_me",
        tags=TAG,
        summary="Utilisateur connecté",
        responses={200: MeSerializer, 401: ERROR_401_AUTH},
    )
    def get(self, request: Request) -> Response:
        return Response(MeSerializer(request.user).data)


class PreferencesView(APIView):
    """Each user sets their own display preferences; every role (`home.view`), and like
    every other endpoint, not while a password change is forced (D-19)."""

    permission_classes = [HasAction("home.view")]

    @extend_schema(
        operation_id="auth_me_preferences_update",
        tags=TAG,
        summary="Changer son thème clair / sombre (EF-72)",
        request=PreferencesSerializer,
        responses={
            200: PreferencesSerializer,
            400: ERROR_400,
            401: ERROR_401_AUTH,
            403: OpenApiResponse(ErrorSerializer, description="password_change_required (D-19)"),
        },
    )
    def patch(self, request: Request) -> Response:
        serializer = PreferencesSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        theme = services.set_theme(
            request.user,  # type: ignore[arg-type]
            serializer.validated_data["theme"],
        )
        return Response(PreferencesSerializer({"theme": theme}).data)


class ChangePasswordView(APIView):
    permission_classes = [SelfServiceEndpoint]

    @extend_schema(
        operation_id="auth_change_password",
        tags=TAG,
        summary="Changer son mot de passe (D-19, RG-03)",
        request=ChangePasswordSerializer,
        responses={204: None, 400: ERROR_400, 401: ERROR_401_AUTH},
    )
    def post(self, request: Request) -> Response:
        serializer = ChangePasswordSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        auth_services.change_password(
            request.user,  # type: ignore[arg-type]
            data["current_password"],
            data["new_password"],
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class PasswordResetRequestView(_PublicAuthView):
    @extend_schema(
        operation_id="auth_password_reset",
        tags=TAG,
        summary="Mot de passe oublié (EF-06)",
        description="Toujours 202, qu’un compte existe ou non.",
        request=PasswordResetSerializer,
        responses={202: None, 400: ERROR_400},
    )
    def post(self, request: Request) -> Response:
        serializer = PasswordResetSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        auth_services.request_password_reset(serializer.validated_data["email"])
        return Response(status=status.HTTP_202_ACCEPTED)


class PasswordResetConfirmView(_PublicAuthView):
    @extend_schema(
        operation_id="auth_password_reset_confirm",
        tags=TAG,
        summary="Choisir un nouveau mot de passe (EF-06)",
        description="Lien valable 30 min et une seule fois ; sinon 400 `invalid_reset_token`.",
        request=PasswordResetConfirmSerializer,
        responses={
            204: None,
            400: OpenApiResponse(
                ErrorSerializer, description="validation_error / invalid_reset_token"
            ),
        },
    )
    def post(self, request: Request) -> Response:
        serializer = PasswordResetConfirmSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        auth_services.confirm_password_reset(data["uid"], data["token"], data["new_password"])
        return Response(status=status.HTTP_204_NO_CONTENT)
