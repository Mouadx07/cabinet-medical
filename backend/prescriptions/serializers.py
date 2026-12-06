"""Prescription API shapes (EF-39, EF-40, EF-44, RG-17, RG-18). Clinical: doctor only (RG-30,
D-11); every endpoint is also refused to other roles by the matrix (§3.2)."""

from typing import Any, ClassVar

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from accounts.models import User
from common.locking import VersionedModelSerializer
from common.serializers import RoleFilteredFieldsMixin
from consultations.models import Consultation
from patients.models import Patient
from prescriptions import services
from prescriptions.models import (
    MAX_DURATION_DAYS,
    Medication,
    Prescription,
    PrescriptionLine,
    PrescriptionTemplate,
    TemplateLine,
)

MAX_LINES = 30
JUSTIFICATION_TOO_SHORT = "La justification doit compter au moins 10 caractères."
MEDICATION_OR_LABEL = "Choisissez un médicament du catalogue ou saisissez un libellé."
MEDICATION_INACTIVE = "Ce médicament n’est plus proposé dans le catalogue."
REASON_REQUIRED = "Indiquez le motif d’annulation."

LINE_OUTPUT_FIELDS = [
    "id",
    "position",
    "medication",
    "medication_name",
    "label",
    "dosage",
    "form",
    "posology",
    "duration_days",
    "quantity",
    "display_name",
]


def _full_name(user: User | None) -> str | None:
    if user is None:
        return None
    return str(user.get_full_name() or user.email)


class MedicationSerializer(serializers.ModelSerializer):
    """A catalog entry (not patient data)."""

    class Meta:
        model = Medication
        fields: ClassVar[list[str]] = [
            "id",
            "brand_name",
            "dci",
            "therapeutic_class",
            "form",
            "strength",
        ]
        read_only_fields = fields


class _LineOutputMixin(serializers.Serializer):
    medication_name = serializers.SerializerMethodField()
    display_name = serializers.CharField(read_only=True)

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_medication_name(self, line: Any) -> str | None:
        return str(line.medication) if line.medication is not None else None


class PrescriptionLineSerializer(
    RoleFilteredFieldsMixin, _LineOutputMixin, serializers.ModelSerializer
):
    class Meta:
        model = PrescriptionLine
        fields: ClassVar[list[str]] = [*LINE_OUTPUT_FIELDS, "override_justification"]
        read_only_fields = fields


class TemplateLineSerializer(
    RoleFilteredFieldsMixin, _LineOutputMixin, serializers.ModelSerializer
):
    class Meta:
        model = TemplateLine
        fields: ClassVar[list[str]] = LINE_OUTPUT_FIELDS
        read_only_fields = fields


class LineInputSerializer(serializers.Serializer):
    """One line as sent by the client (EF-39): catalog medication or free label."""

    medication = serializers.PrimaryKeyRelatedField(
        queryset=Medication.objects.all(), required=False, allow_null=True
    )
    label = serializers.CharField(  # type: ignore[assignment]  # a field named like Field.label
        max_length=200, allow_blank=True, required=False, default=""
    )
    dosage = serializers.CharField(max_length=60, allow_blank=True, required=False, default="")
    form = serializers.CharField(max_length=60, allow_blank=True, required=False, default="")
    posology = serializers.CharField(max_length=300)
    duration_days = serializers.IntegerField(
        min_value=1, max_value=MAX_DURATION_DAYS, required=False, allow_null=True
    )
    quantity = serializers.IntegerField(min_value=1, max_value=999, required=False, default=1)

    def validate_medication(self, medication: Medication | None) -> Medication | None:
        if medication is not None and not medication.is_active:
            raise serializers.ValidationError(MEDICATION_INACTIVE)
        return medication

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if attrs.get("medication") is None and not attrs.get("label"):
            raise serializers.ValidationError({"label": [MEDICATION_OR_LABEL]})
        return attrs


class PrescriptionLineInputSerializer(LineInputSerializer):
    # RG-18: measured after trimming; empty means « no override ».
    override_justification = serializers.CharField(
        max_length=1000, allow_blank=True, required=False, default="", trim_whitespace=True
    )

    def validate_override_justification(self, value: str) -> str:
        if value and len(value) < services.MIN_JUSTIFICATION:
            raise serializers.ValidationError(JUSTIFICATION_TOO_SHORT)
        return value


class AllergyAlertSerializer(serializers.Serializer):
    """EF-40: a line matching an allergy of the patient (RG-18)."""

    line = serializers.IntegerField(help_text="Index de la ligne (à partir de 0).")
    allergy = serializers.UUIDField()
    substance = serializers.CharField()
    matched_on = serializers.ChoiceField(choices=["dci", "class"])


class PrescriptionPatientSerializer(serializers.ModelSerializer):
    """The patient shown in a prescription list row: id, file number, first and last name."""

    class Meta:
        model = Patient
        fields: ClassVar[list[str]] = ["id", "file_number", "first_name", "last_name"]
        read_only_fields = fields


class PrescriptionSerializer(RoleFilteredFieldsMixin, VersionedModelSerializer):
    """A prescription with its lines and its current allergy alerts (EF-40)."""

    patient = serializers.UUIDField(source="consultation.patient_id", read_only=True)
    patient_detail = PrescriptionPatientSerializer(source="consultation.patient", read_only=True)
    doctor_name = serializers.SerializerMethodField()
    lines = PrescriptionLineSerializer(many=True, read_only=True)
    allergy_alerts = serializers.SerializerMethodField(
        help_text="Lignes qui correspondent à une allergie du patient (RG-18)."
    )

    class Meta:
        model = Prescription
        fields: ClassVar[list[str]] = [
            "id",
            "consultation",
            "patient",
            "patient_detail",
            "doctor",
            "doctor_name",
            "status",
            "number",
            "validated_at",
            "cancelled_at",
            "cancel_reason",
            "renewed_from",
            "lines",
            "allergy_alerts",
            "created_at",
            "updated_at",
            "version",
        ]
        read_only_fields = fields

    @extend_schema_field(serializers.CharField())
    def get_doctor_name(self, prescription: Prescription) -> str | None:
        return _full_name(prescription.doctor)

    @extend_schema_field(AllergyAlertSerializer(many=True))
    def get_allergy_alerts(self, prescription: Prescription) -> list[dict[str, Any]]:
        return services.alerts_payload(services.prescription_alerts(prescription))


class PrescriptionCreateSerializer(serializers.Serializer):
    consultation = serializers.PrimaryKeyRelatedField(queryset=Consultation.objects.all())
    template = serializers.PrimaryKeyRelatedField(
        queryset=PrescriptionTemplate.objects.all(), required=False, allow_null=True
    )


class PrescriptionUpdateSerializer(serializers.Serializer):
    """Draft save: the whole list of lines, `version` required (RG-26)."""

    version = serializers.IntegerField(min_value=1)
    lines = serializers.ListField(child=PrescriptionLineInputSerializer(), max_length=MAX_LINES)


class PrescriptionVersionSerializer(serializers.Serializer):
    version = serializers.IntegerField(min_value=1)


class PrescriptionCancelSerializer(serializers.Serializer):
    version = serializers.IntegerField(min_value=1)
    reason = serializers.CharField(
        max_length=300,
        trim_whitespace=True,
        error_messages={"blank": REASON_REQUIRED, "required": REASON_REQUIRED},
    )


class RenewSerializer(serializers.Serializer):
    consultation = serializers.PrimaryKeyRelatedField(
        queryset=Consultation.objects.all(),
        required=False,
        allow_null=True,
        help_text="Consultation de la nouvelle ordonnance (par défaut : celle de l’originale).",
    )


class PrescriptionTemplateSerializer(RoleFilteredFieldsMixin, VersionedModelSerializer):
    lines = TemplateLineSerializer(many=True, read_only=True)

    class Meta:
        model = PrescriptionTemplate
        fields: ClassVar[list[str]] = [
            "id",
            "name",
            "is_archived",
            "lines",
            "created_at",
            "updated_at",
            "version",
        ]
        read_only_fields = fields


class TemplateCreateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100, trim_whitespace=True)
    lines = serializers.ListField(child=LineInputSerializer(), min_length=1, max_length=MAX_LINES)


class TemplateUpdateSerializer(serializers.Serializer):
    version = serializers.IntegerField(min_value=1)
    name = serializers.CharField(max_length=100, trim_whitespace=True, required=False)
    lines = serializers.ListField(
        child=LineInputSerializer(), min_length=1, max_length=MAX_LINES, required=False
    )


class PrescriptionConflictErrorSerializer(serializers.Serializer):
    """HTTP 409 of the prescription endpoints: the standard error, plus `alerts` on an allergy
    alert (RG-18), or `modified_by`/`modified_at` on a stale version (RG-26, D-23)."""

    code = serializers.CharField()
    message = serializers.CharField()
    fields = serializers.DictField(  # type: ignore[assignment]
        child=serializers.ListField(child=serializers.CharField())
    )
    alerts = AllergyAlertSerializer(many=True, required=False)
    modified_by = serializers.CharField(required=False)
    modified_at = serializers.DateTimeField(required=False)
