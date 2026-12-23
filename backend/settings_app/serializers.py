"""Serializers of the clinic settings API (EF-45, EF-60 → EF-62, D-09)."""

from decimal import Decimal
from typing import Any

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers
from rest_framework.validators import UniqueValidator

from accounts.models import Role, User
from common.validators import normalize_phone, validate_moroccan_phone
from patients.models import CoverageOrganism
from settings_app import services
from settings_app.images import ImageField, data_url
from settings_app.models import (
    MAX_DURATION,
    MIN_DURATION,
    Act,
    AppointmentType,
    ClinicSettings,
    Closure,
    ClosureKind,
    OpeningHours,
    ReimbursementRule,
)

DURATION_STEP = 5
DURATION_GRID = "La durée doit être un multiple de 5 minutes (5 à 120 min)."
CLOSURE_DATES = "La date de fin doit être égale ou postérieure à la date de début."
LEAVE_NEEDS_DOCTOR = "Choisissez le médecin concerné par ce congé."
INACTIVE_ACT = "Cet acte est désactivé : choisissez un acte actif."
INPE_REQUIRED = "Indiquez l’INPE du médecin."


class _PhoneField(serializers.CharField):
    def to_internal_value(self, data: Any) -> str:
        return super().to_internal_value(normalize_phone(data) if isinstance(data, str) else data)


class _VersionOnUpdate(serializers.Serializer):
    """`version` is required when an existing record is updated (RG-26), even in a PATCH."""

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if self.instance is not None and "version" not in attrs:
            raise serializers.ValidationError({"version": ["Ce champ est obligatoire."]})
        return super().validate(attrs)


# --- Clinic (EF-62) --------------------------------------------------------------------------


class ClinicSettingsSerializer(serializers.ModelSerializer):
    logo = serializers.SerializerMethodField(help_text="Logo en URL `data:` ; null sans logo.")

    class Meta:
        model = ClinicSettings
        fields = ["id", "name", "address", "phone", "document_mentions", "logo", "updated_at"]
        fields += ["version"]
        read_only_fields = fields

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_logo(self, clinic: ClinicSettings) -> str | None:
        return data_url(clinic.logo, clinic.logo_type)


class ClinicSettingsUpdateSerializer(serializers.ModelSerializer):
    """Multipart: the text fields, an optional new logo (PNG/JPEG ≤ 1 Mo) or its removal."""

    phone = _PhoneField(
        max_length=13, required=False, allow_blank=True, validators=[validate_moroccan_phone]
    )
    logo = ImageField(required=False, help_text="PNG ou JPEG, 1 Mo au plus.")
    remove_logo = serializers.BooleanField(required=False, default=False)
    version = serializers.IntegerField(min_value=1)

    class Meta:
        model = ClinicSettings
        fields = ["name", "address", "phone", "document_mentions", "logo", "remove_logo"]
        fields += ["version"]

    def validate_name(self, value: str) -> str:
        return value.strip()


# --- Opening hours (EF-60) -------------------------------------------------------------------


class OpeningHoursSerializer(serializers.ModelSerializer):
    weekday_label = serializers.CharField(source="get_weekday_display", read_only=True)

    class Meta:
        model = OpeningHours
        fields = ["id", "weekday", "weekday_label", "is_open", "start", "end"]
        fields += ["break_start", "break_end", "version"]
        read_only_fields = fields


class OpeningDayWriteSerializer(serializers.Serializer):
    weekday = serializers.IntegerField(min_value=0, max_value=6)
    is_open = serializers.BooleanField()
    start = serializers.TimeField(required=False, allow_null=True)
    end = serializers.TimeField(required=False, allow_null=True)
    break_start = serializers.TimeField(required=False, allow_null=True)
    break_end = serializers.TimeField(required=False, allow_null=True)
    version = serializers.IntegerField(min_value=1)


class OpeningWeekWriteSerializer(serializers.Serializer):
    """The 7 days at once. Field errors use dotted paths (`days.2.end`) so the form puts
    each message under its field."""

    days = OpeningDayWriteSerializer(many=True)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        errors: dict[str, list[str]] = {}
        for index, day in enumerate(attrs["days"]):
            for field, messages in services.day_errors(day).items():
                errors[f"days.{index}.{field}"] = messages
        if errors:
            raise serializers.ValidationError(errors)
        return attrs


# --- Closures (EF-60) ------------------------------------------------------------------------


def _doctors() -> Any:
    return User.objects.filter(roles__contains=[Role.MEDECIN])


class ClosureSerializer(serializers.ModelSerializer):
    doctor_name = serializers.SerializerMethodField()

    class Meta:
        model = Closure
        fields = ["id", "kind", "start_date", "end_date", "reason", "doctor", "doctor_name"]
        fields += ["is_active", "created_at", "updated_at", "version"]
        read_only_fields = fields

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_doctor_name(self, closure: Closure) -> str | None:
        doctor = closure.doctor
        return (doctor.get_full_name() or doctor.email) if doctor else None


class ClosureWriteSerializer(_VersionOnUpdate, serializers.ModelSerializer):
    doctor = serializers.PrimaryKeyRelatedField(
        queryset=_doctors(), required=False, allow_null=True
    )
    version = serializers.IntegerField(min_value=1, required=False)

    class Meta:
        model = Closure
        fields = ["kind", "start_date", "end_date", "reason", "doctor", "version"]

    def validate_reason(self, value: str) -> str:
        return value.strip()

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        current = self.instance

        def value(name: str) -> Any:
            return attrs[name] if name in attrs else getattr(current, name, None)

        start, end = value("start_date"), value("end_date")
        if start is not None and end is not None and end < start:
            raise serializers.ValidationError({"end_date": [CLOSURE_DATES]})
        if value("kind") == ClosureKind.LEAVE and value("doctor") is None:
            raise serializers.ValidationError({"doctor": [LEAVE_NEEDS_DOCTOR]})
        return super().validate(attrs)


# --- Acts (EF-45) ----------------------------------------------------------------------------


class ActSerializer(serializers.ModelSerializer):
    class Meta:
        model = Act
        fields = ["id", "code", "label", "price", "is_active", "updated_at", "version"]
        read_only_fields = fields


class ActWriteSerializer(_VersionOnUpdate, serializers.ModelSerializer):
    price = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=Decimal("0"))
    version = serializers.IntegerField(min_value=1, required=False)

    class Meta:
        model = Act
        fields = ["code", "label", "price", "is_active", "version"]
        extra_kwargs = {
            "code": {
                "validators": [
                    UniqueValidator(Act.objects.all(), message="Ce code d’acte existe déjà.")
                ]
            }
        }

    def to_internal_value(self, data: Any) -> Any:
        if hasattr(data, "copy") and isinstance(data.get("code"), str):
            data = data.copy()
            data["code"] = data["code"].strip().upper()
        return super().to_internal_value(data)

    def validate_label(self, value: str) -> str:
        return value.strip()


# --- Appointment types (EF-61) ---------------------------------------------------------------


class AppointmentTypeSerializer(serializers.ModelSerializer):
    default_act_label = serializers.SerializerMethodField()

    class Meta:
        model = AppointmentType
        fields = ["id", "label", "default_duration", "color", "default_act", "default_act_label"]
        fields += ["is_active", "updated_at", "version"]
        read_only_fields = fields

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_default_act_label(self, appointment_type: AppointmentType) -> str | None:
        act = appointment_type.default_act
        return f"{act.code} — {act.label}" if act else None


class AppointmentTypeWriteSerializer(_VersionOnUpdate, serializers.ModelSerializer):
    default_duration = serializers.IntegerField(min_value=MIN_DURATION, max_value=MAX_DURATION)
    default_act = serializers.PrimaryKeyRelatedField(
        queryset=Act.objects.all(), required=False, allow_null=True
    )
    version = serializers.IntegerField(min_value=1, required=False)

    class Meta:
        model = AppointmentType
        fields = ["label", "default_duration", "color", "default_act", "is_active", "version"]
        extra_kwargs = {
            "label": {
                "validators": [
                    UniqueValidator(
                        AppointmentType.objects.all(),
                        message="Ce type de rendez-vous existe déjà.",
                        lookup="iexact",
                    )
                ]
            }
        }

    def validate_label(self, value: str) -> str:
        return value.strip()

    def validate_default_duration(self, value: int) -> int:
        if value % DURATION_STEP:
            raise serializers.ValidationError(DURATION_GRID)
        return value

    def validate_default_act(self, act: Act | None) -> Act | None:
        current = getattr(self.instance, "default_act_id", None)
        if act is not None and not act.is_active and act.pk != current:
            raise serializers.ValidationError(INACTIVE_ACT)
        return act


# --- Reimbursement rules (EF-64, D-60) --------------------------------------------------------

RULE_ORGANISMS = [(value, label) for value, label in CoverageOrganism.choices if value != "NONE"]
RATE_FIELD: dict[str, Any] = {
    "max_digits": 5,
    "decimal_places": 2,
    "min_value": Decimal("0"),
    "max_value": Decimal("100"),
}


class ReimbursementRuleSerializer(serializers.ModelSerializer):
    act_code = serializers.CharField(source="act.code", read_only=True)
    act_label = serializers.CharField(source="act.label", read_only=True)
    act_price = serializers.DecimalField(
        source="act.price", max_digits=10, decimal_places=2, read_only=True
    )
    organism = serializers.ChoiceField(choices=RULE_ORGANISMS, read_only=True)
    organism_label = serializers.SerializerMethodField()

    class Meta:
        model = ReimbursementRule
        fields = ["id", "act", "act_code", "act_label", "act_price", "organism"]
        fields += ["organism_label", "base", "rate", "ald_rate", "to_verify", "is_active"]
        fields += ["updated_at", "version"]
        read_only_fields = fields

    def get_organism_label(self, rule: ReimbursementRule) -> str:
        return str(CoverageOrganism(rule.organism).label)


class ReimbursementRuleWriteSerializer(_VersionOnUpdate, serializers.ModelSerializer):
    act = serializers.PrimaryKeyRelatedField(queryset=Act.objects.all())
    organism = serializers.ChoiceField(choices=RULE_ORGANISMS)
    base = serializers.DecimalField(
        max_digits=10,
        decimal_places=2,
        min_value=Decimal("0"),
        help_text="Base de remboursement par unité (tarif de référence), en MAD.",
    )
    rate = serializers.DecimalField(help_text="Taux de remboursement, en %.", **RATE_FIELD)
    ald_rate = serializers.DecimalField(
        help_text="Taux appliqué à un patient en ALD, en %.", **RATE_FIELD
    )
    version = serializers.IntegerField(min_value=1, required=False)

    class Meta:
        model = ReimbursementRule
        fields = ["act", "organism", "base", "rate", "ald_rate", "to_verify", "is_active"]
        fields += ["version"]
        validators: list[Any] = []  # the duplicate check below names the field

    def validate_act(self, act: Act) -> Act:
        current = getattr(self.instance, "act_id", None)
        if not act.is_active and act.pk != current:
            raise serializers.ValidationError(INACTIVE_ACT)
        return act

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        attrs = super().validate(attrs)
        act = attrs.get("act", getattr(self.instance, "act", None))
        organism = attrs.get("organism", getattr(self.instance, "organism", None))
        others = ReimbursementRule.objects.filter(act=act, organism=organism)
        if self.instance is not None:
            others = others.exclude(pk=self.instance.pk)
        if others.exists():
            raise serializers.ValidationError({"organism": [services.DUPLICATE_RULE]})
        return attrs


# --- Doctor profiles (D-09, EF-62) -----------------------------------------------------------


def _profile(user: User) -> Any:
    return getattr(user, "doctor_profile", None)


class DoctorSerializer(serializers.ModelSerializer):
    """A doctor account with its profile; `version` is the profile's (null before the first
    save)."""

    full_name = serializers.SerializerMethodField()
    inpe = serializers.SerializerMethodField()
    has_signature = serializers.SerializerMethodField()
    has_stamp = serializers.SerializerMethodField()
    version = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ["id", "full_name", "email", "is_active", "inpe", "has_signature", "has_stamp"]
        fields += ["version"]
        read_only_fields = fields

    def get_full_name(self, user: User) -> str:
        return user.get_full_name() or user.email

    def get_inpe(self, user: User) -> str:
        profile = _profile(user)
        return profile.inpe if profile else ""

    def get_has_signature(self, user: User) -> bool:
        profile = _profile(user)
        return bool(profile and profile.signature)

    def get_has_stamp(self, user: User) -> bool:
        profile = _profile(user)
        return bool(profile and profile.stamp)

    @extend_schema_field(serializers.IntegerField(allow_null=True))
    def get_version(self, user: User) -> int | None:
        profile = _profile(user)
        return profile.version if profile else None


class DoctorDetailSerializer(DoctorSerializer):
    signature = serializers.SerializerMethodField(help_text="URL `data:` ; null sans image.")
    stamp = serializers.SerializerMethodField(help_text="URL `data:` ; null sans image.")

    class Meta(DoctorSerializer.Meta):
        fields = [*DoctorSerializer.Meta.fields, "signature", "stamp"]
        read_only_fields = fields

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_signature(self, user: User) -> str | None:
        profile = _profile(user)
        return data_url(profile.signature, profile.signature_type) if profile else None

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_stamp(self, user: User) -> str | None:
        profile = _profile(user)
        return data_url(profile.stamp, profile.stamp_type) if profile else None


class DoctorProfileWriteSerializer(serializers.Serializer):
    """Multipart. `version` is required once the profile exists (RG-26)."""

    inpe = serializers.CharField(max_length=20)
    signature = ImageField(required=False, help_text="PNG ou JPEG, 1 Mo au plus.")
    stamp = ImageField(required=False, help_text="PNG ou JPEG, 1 Mo au plus.")
    remove_signature = serializers.BooleanField(required=False, default=False)
    remove_stamp = serializers.BooleanField(required=False, default=False)
    version = serializers.IntegerField(min_value=1, required=False, allow_null=True)

    def validate_inpe(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError(INPE_REQUIRED)
        return value
