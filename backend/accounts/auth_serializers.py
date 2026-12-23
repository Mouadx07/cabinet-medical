"""Authentication payloads (EF-01 → EF-07). Passwords are write-only; the refresh token
never appears in a body (it travels in the httpOnly cookie, ENF-04)."""

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from accounts.models import Role, Theme, User
from accounts.services import theme_of


def _password_field(**kwargs: object) -> serializers.CharField:
    return serializers.CharField(
        write_only=True,
        trim_whitespace=False,
        max_length=128,
        style={"input_type": "password"},
        **kwargs,  # type: ignore[arg-type]
    )


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField(max_length=254)
    password = _password_field()


class MeSerializer(serializers.ModelSerializer):
    """The connected user, as the frontend needs it (launcher by roles, forced change)."""

    full_name = serializers.CharField(source="get_full_name", read_only=True)
    roles = serializers.ListField(
        child=serializers.ChoiceField(choices=Role.choices),
        read_only=True,
        help_text="Un ou plusieurs rôles (D-69), dans l’ordre Médecin, Secrétaire, Responsable",
    )
    theme = serializers.SerializerMethodField(help_text="Thème choisi par l’utilisateur (EF-72)")

    class Meta:
        model = User
        fields = [
            "id",
            "email",
            "first_name",
            "last_name",
            "full_name",
            "roles",
            "must_change_password",
            "theme",
        ]
        read_only_fields = fields

    @extend_schema_field(serializers.ChoiceField(choices=Theme.choices))
    def get_theme(self, user: User) -> str:
        return theme_of(user)


class PreferencesSerializer(serializers.Serializer):
    """The user's own display preferences (EF-72)."""

    theme = serializers.ChoiceField(choices=Theme.choices)


class SessionSerializer(serializers.Serializer):
    access = serializers.CharField(help_text="Jeton d’accès (15 min), à garder en mémoire.")
    access_expires_at = serializers.DateTimeField()
    session_expires_at = serializers.DateTimeField(help_text="Fin absolue de la session (12 h).")
    user = MeSerializer()


class ChangePasswordSerializer(serializers.Serializer):
    current_password = _password_field()
    new_password = _password_field(help_text="RG-03 : 12 caractères, différent des 3 précédents.")


class PasswordResetSerializer(serializers.Serializer):
    email = serializers.EmailField(max_length=254)


class PasswordResetConfirmSerializer(serializers.Serializer):
    uid = serializers.CharField(max_length=64)
    token = serializers.CharField(max_length=128)
    new_password = _password_field(help_text="RG-03 : 12 caractères, différent des 3 précédents.")
