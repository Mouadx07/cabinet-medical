"""Patient payloads (EF-12 → EF-18, RG-05, RG-06, RG-26, RG-30, D-10, D-11).

The patient file holds no clinical field (D-11); the serializers still use
`RoleFilteredFieldsMixin` so the RG-30 / D-10 rules apply the day one is added.
"""

from typing import Any

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from common.permissions_matrix import Perm, permission_for
from common.serializers import RoleFilteredFieldsMixin
from common.validators import (
    normalize_cin,
    normalize_phone,
    validate_cin,
    validate_moroccan_phone,
)
from patients.models import Patient
from patients.relations import balance_due, next_appointment_at
from patients.services import Match
from patients.validators import age_on, today

READ_FIELDS = [
    "id",
    "file_number",
    "last_name",
    "first_name",
    "sex",
    "birth_date",
    "age",
    "cin",
    "phone",
    "email",
    "address",
    "city",
    "emergency_contact_name",
    "emergency_contact_phone",
    "coverage_organism",
    "registration_number",
    "is_ald",
    "reminder_consent",
    "status",
    "merged_into",
    "next_appointment_at",
    "balance_due",
    "created_at",
    "updated_at",
    "version",
]


class PatientSerializer(RoleFilteredFieldsMixin, serializers.ModelSerializer):
    """A patient file as the doctor and the secretary see it (administrative data only)."""

    age = serializers.SerializerMethodField(help_text="Âge en années révolues (EF-18)")
    cin = serializers.CharField(allow_null=True, read_only=True)
    next_appointment_at = serializers.SerializerMethodField(
        help_text="Début du prochain rendez-vous Planifié ou Confirmé (EF-18, D-46)"
    )
    balance_due = serializers.SerializerMethodField(
        help_text="Reste à payer des factures émises, en MAD (EF-18, EF-50, D-46) ; absent "
        "pour un rôle qui ne voit pas les factures"
    )

    class Meta:
        model = Patient
        fields = READ_FIELDS
        read_only_fields = READ_FIELDS

    def get_fields(self) -> dict[str, serializers.Field]:
        fields = super().get_fields()
        if not getattr(self, "schema_full_view", False) and (
            permission_for(self._user(), "billing.view") == Perm.NO
        ):
            fields.pop("balance_due", None)  # absent, not null (RG-30 style)
        return fields

    @extend_schema_field(serializers.DecimalField(max_digits=12, decimal_places=2))
    def get_balance_due(self, patient: Patient) -> str:
        return f"{balance_due(patient):.2f}"

    def get_age(self, patient: Patient) -> int:
        return age_on(patient.birth_date, today())

    @extend_schema_field(serializers.DateTimeField(allow_null=True))
    def get_next_appointment_at(self, patient: Patient) -> Any:
        moment = next_appointment_at(patient)
        return serializers.DateTimeField().to_representation(moment) if moment else None


class PatientSummarySerializer(RoleFilteredFieldsMixin, serializers.ModelSerializer):
    """A patient in a list of candidates (EF-13)."""

    age = serializers.SerializerMethodField()

    class Meta:
        model = Patient
        fields = ["id", "file_number", "last_name", "first_name", "birth_date", "age", "status"]
        read_only_fields = fields

    def get_age(self, patient: Patient) -> int:
        return age_on(patient.birth_date, today())


class DuplicateCandidateSerializer(serializers.Serializer):
    patient = PatientSummarySerializer(read_only=True)
    match = serializers.ChoiceField(
        choices=Match.CHOICES, read_only=True, help_text="cin : même CIN ; identity : même identité"
    )


def _normalized_phone(value: Any) -> Any:
    return normalize_phone(value) if isinstance(value, str) else value


class _PhoneField(serializers.CharField):
    def to_internal_value(self, data: Any) -> str:
        return super().to_internal_value(_normalized_phone(data))


class _CinField(serializers.CharField):
    def to_internal_value(self, data: Any) -> str:
        value = super().to_internal_value(data)
        return normalize_cin(value)


class PatientWriteSerializer(RoleFilteredFieldsMixin, serializers.ModelSerializer):
    """EF-12 fields: name, first name, sex, birth date and phone are required at creation;
    the rest is optional. Formats per RG-06; an empty CIN is stored as null."""

    cin = _CinField(
        max_length=8, required=False, allow_blank=True, allow_null=True, validators=[validate_cin]
    )
    phone = _PhoneField(max_length=13, validators=[validate_moroccan_phone])
    emergency_contact_phone = _PhoneField(
        max_length=13, required=False, allow_blank=True, validators=[validate_moroccan_phone]
    )

    class Meta:
        model = Patient
        fields = [
            "last_name",
            "first_name",
            "sex",
            "birth_date",
            "cin",
            "phone",
            "email",
            "address",
            "city",
            "emergency_contact_name",
            "emergency_contact_phone",
            "coverage_organism",
            "registration_number",
            "is_ald",
            "reminder_consent",
        ]
        extra_kwargs = {
            "phone": {"required": True},
        }

    def validate_last_name(self, value: str) -> str:
        return value.strip()

    def validate_first_name(self, value: str) -> str:
        return value.strip()

    def validate_cin(self, value: str | None) -> str | None:
        return value or None


class PatientCreateSerializer(PatientWriteSerializer):
    duplicate_justification = serializers.CharField(
        required=False,
        allow_blank=True,
        max_length=500,
        help_text="Obligatoire si des fiches de même identité existent (RG-05). Auditée.",
    )

    class Meta(PatientWriteSerializer.Meta):
        fields = [*PatientWriteSerializer.Meta.fields, "duplicate_justification"]


class PatientUpdateSerializer(PatientWriteSerializer):
    """Partial update; `version` is required all the same (RG-26)."""

    version = serializers.IntegerField(min_value=1)

    class Meta(PatientWriteSerializer.Meta):
        fields = [*PatientWriteSerializer.Meta.fields, "version"]

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if "version" not in attrs:
            raise serializers.ValidationError(
                {"version": [self.fields["version"].error_messages["required"]]}
            )
        return super().validate(attrs)


class DuplicateCheckSerializer(serializers.Serializer):
    """EF-13: sent in the body, never in the URL (personal data)."""

    last_name = serializers.CharField(max_length=100, required=False, allow_blank=True)
    first_name = serializers.CharField(max_length=100, required=False, allow_blank=True)
    birth_date = serializers.DateField(required=False, allow_null=True)
    cin = _CinField(max_length=8, required=False, allow_blank=True, allow_null=True)
    exclude = serializers.UUIDField(
        required=False, allow_null=True, help_text="Fiche à ignorer (celle en cours d’édition)"
    )


class DuplicateCheckResultSerializer(serializers.Serializer):
    candidates = DuplicateCandidateSerializer(many=True)


class MergeSerializer(serializers.Serializer):
    """EF-16: the kept file is the one in the URL; both versions are checked (RG-26)."""

    source_id = serializers.UUIDField(help_text="Fiche absorbée (doublon)")
    source_version = serializers.IntegerField(min_value=1)
    version = serializers.IntegerField(min_value=1, help_text="Version de la fiche conservée")
    confirm = serializers.BooleanField(help_text="Confirmation explicite, doit valoir true")


class PatientCountsSerializer(serializers.Serializer):
    """Smart-button counts (EF-18). A key the role may not see is absent (RG-30, D-11)."""

    appointments = serializers.IntegerField(required=False)
    consultations = serializers.IntegerField(required=False, help_text="Médecin uniquement")
    documents = serializers.IntegerField(required=False, help_text="Médecin uniquement")
    invoices = serializers.IntegerField(required=False)
