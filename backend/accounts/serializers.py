"""Account administration payloads (EF-08 → EF-11, D-39, D-40).

Passwords are write-only and only accepted at creation (D-39): no response ever holds one.
"""

from typing import Any

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from accounts.models import Role, User, ordered_roles
from accounts.services import role_set_error
from common.validators import validate_moroccan_phone


class UserStatus:
    ACTIVE = "active"
    LOCKED = "locked"
    INACTIVE = "inactive"
    CHOICES = (
        (ACTIVE, "Actif"),
        (LOCKED, "Verrouillé"),
        (INACTIVE, "Désactivé"),
    )


def user_status(user: User) -> str:
    if not user.is_active:
        return UserStatus.INACTIVE
    return UserStatus.LOCKED if user.is_locked else UserStatus.ACTIVE


class UserSerializer(serializers.ModelSerializer):
    """An account as the administrator sees it. No password hash, no lockout counter."""

    full_name = serializers.CharField(source="get_full_name", read_only=True)
    roles = serializers.ListField(
        child=serializers.ChoiceField(choices=Role.choices), read_only=True
    )
    status = serializers.SerializerMethodField(help_text="active, locked ou inactive (EF-11)")

    class Meta:
        model = User
        fields = [
            "id",
            "email",
            "first_name",
            "last_name",
            "full_name",
            "phone",
            "roles",
            "is_active",
            "status",
            "locked_until",
            "must_change_password",
            "created_at",
            "updated_at",
            "version",
        ]
        read_only_fields = fields

    @extend_schema_field(serializers.ChoiceField(choices=UserStatus.CHOICES))
    def get_status(self, user: User) -> str:
        return user_status(user)


class _IdentityFields(serializers.Serializer):
    email = serializers.EmailField(max_length=254)
    first_name = serializers.CharField(max_length=150)
    last_name = serializers.CharField(max_length=150)
    phone = serializers.CharField(
        max_length=13, required=False, allow_blank=True, validators=[validate_moroccan_phone]
    )


class RolesField(serializers.ListField):
    """One or more roles; the allowed sets are checked here, before any write (D-69)."""

    def __init__(self, **kwargs: Any) -> None:
        kwargs.setdefault(
            "help_text",
            "Un rôle, ou Responsable cumulé avec Médecin ou avec Secrétaire (D-69).",
        )
        super().__init__(child=serializers.ChoiceField(choices=Role.choices), **kwargs)

    def to_internal_value(self, data: Any) -> list[str]:
        roles: list[str] = super().to_internal_value(data)
        if error := role_set_error(roles):
            raise serializers.ValidationError(error)
        return ordered_roles(roles)


class UserCreateSerializer(_IdentityFields):
    """EF-08: the temporary password is typed by the administrator (D-39), RG-03 applies."""

    roles = RolesField()
    password = serializers.CharField(
        write_only=True,
        trim_whitespace=False,
        max_length=128,
        style={"input_type": "password"},
        help_text="Mot de passe provisoire, à changer à la première connexion (RG-03).",
    )


class UserUpdateSerializer(_IdentityFields):
    """Administrative fields only. The roles and the status have their own actions."""

    version = serializers.IntegerField(min_value=1)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        # Used with partial=True (PATCH): every field is optional except the version (RG-26).
        if "version" not in attrs:
            raise serializers.ValidationError({"version": ["Ce champ est obligatoire."]})
        return attrs


class VersionSerializer(serializers.Serializer):
    """Body of the status actions: the version the client read (RG-26)."""

    version = serializers.IntegerField(min_value=1)


class RolesChangeSerializer(VersionSerializer):
    roles = RolesField()
