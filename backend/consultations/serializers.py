"""Consultation API shapes (EF-33 → EF-37, RG-15, RG-16). Clinical: doctor only (RG-30, D-11).

RG-15 ranges come from `consultations.models.VITAL_RANGES`; the service checks them again on the
stored values merged with the patch (systolic > diastolic), where a partial patch cannot hide a
conflict with what is stored.
"""

from typing import Any, ClassVar

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from accounts.models import User
from common.locking import VersionedModelSerializer
from common.serializers import RoleFilteredFieldsMixin
from consultations import services
from consultations.models import TEXT_SECTIONS, VITAL_RANGES, Amendment, Consultation
from patients.models import Patient
from scheduling.models import Appointment

TEXT_MAX = 10_000
VITAL_FIELDS = tuple(VITAL_RANGES)


def _full_name(user: User | None) -> str | None:
    if user is None:
        return None
    return str(user.get_full_name() or user.email)


class ConsultationPatientSerializer(serializers.ModelSerializer):
    """The patient shown in a consultation list row: id, file number, first and last name."""

    class Meta:
        model = Patient
        fields: ClassVar[list[str]] = ["id", "file_number", "first_name", "last_name"]
        read_only_fields = fields


class AmendmentSerializer(RoleFilteredFieldsMixin, serializers.ModelSerializer):
    """An amendment (RG-16): text, motive (« motif »), author, date. Never edited."""

    author_name = serializers.SerializerMethodField()

    class Meta:
        model = Amendment
        fields: ClassVar[list[str]] = [
            "id",
            "consultation",
            "text",
            "motive",
            "author",
            "author_name",
            "created_at",
        ]
        read_only_fields = fields

    @extend_schema_field(serializers.CharField())
    def get_author_name(self, amendment: Amendment) -> str | None:
        return _full_name(amendment.author)


class AmendmentCreateSerializer(RoleFilteredFieldsMixin, serializers.ModelSerializer):
    text = serializers.CharField(max_length=TEXT_MAX, trim_whitespace=True)
    motive = serializers.CharField(max_length=300, trim_whitespace=True)

    class Meta:
        model = Amendment
        fields: ClassVar[list[str]] = ["text", "motive"]


def _vital_field(name: str) -> serializers.Field:
    """A typed vital with its RG-15 bounds and a French message (EF-35)."""
    low, high = VITAL_RANGES[name]
    model_field: Any = Consultation._meta.get_field(name)
    # Django's validators apply `message % params`: a literal « % » (SpO2) must be doubled.
    message = services.range_message(name).replace("%", "%%")
    errors = {"min_value": message, "max_value": message}
    if model_field.get_internal_type() == "DecimalField":
        return serializers.DecimalField(
            max_digits=model_field.max_digits + 2,  # extra digits → range message, not format
            decimal_places=model_field.decimal_places,
            min_value=low,
            max_value=high,
            allow_null=True,
            required=False,
            error_messages=errors,
        )
    return serializers.IntegerField(
        min_value=int(low),
        max_value=int(high),
        allow_null=True,
        required=False,
        error_messages=errors,
    )


class ConsultationSerializer(RoleFilteredFieldsMixin, VersionedModelSerializer):
    """A consultation with its amendments and the vitals to highlight (RG-15)."""

    patient_detail = ConsultationPatientSerializer(source="patient", read_only=True)
    doctor_name = serializers.SerializerMethodField()
    abnormal = serializers.SerializerMethodField(
        help_text="Constantes à surligner (RG-15) : TA ≥ 140/90, température ≥ 38 °C, SpO2 < 94 %."
    )
    amendments = AmendmentSerializer(many=True, read_only=True)

    class Meta:
        model = Consultation
        fields: ClassVar[list[str]] = [
            "id",
            "patient",
            "patient_detail",
            "doctor",
            "doctor_name",
            "appointment",
            "date",
            "status",
            "finalized_at",
            *TEXT_SECTIONS,
            "icd10_code",
            *VITAL_FIELDS,
            "bmi",
            "abnormal",
            "ai_sections",
            "amendments",
            "created_at",
            "updated_at",
            "version",
        ]
        read_only_fields: ClassVar[list[str]] = [
            "id",
            "patient",
            "doctor",
            "appointment",
            "date",
            "status",
            "finalized_at",
            "bmi",
            "created_at",
            "updated_at",
        ]

    @extend_schema_field(serializers.CharField())
    def get_doctor_name(self, consultation: Consultation) -> str | None:
        return _full_name(consultation.doctor)

    @extend_schema_field(serializers.ListField(child=serializers.ChoiceField(VITAL_FIELDS)))
    def get_abnormal(self, consultation: Consultation) -> list[str]:
        return services.abnormal_flags(consultation)


class ConsultationUpdateSerializer(RoleFilteredFieldsMixin, VersionedModelSerializer):
    """Draft autosave (EF-36): any subset of the note, `version` required (RG-26)."""

    version = serializers.IntegerField(min_value=1)
    visit_reason = serializers.CharField(max_length=TEXT_MAX, allow_blank=True, required=False)
    anamnesis = serializers.CharField(max_length=TEXT_MAX, allow_blank=True, required=False)
    examination = serializers.CharField(max_length=TEXT_MAX, allow_blank=True, required=False)
    diagnosis = serializers.CharField(max_length=TEXT_MAX, allow_blank=True, required=False)
    plan = serializers.CharField(max_length=TEXT_MAX, allow_blank=True, required=False)
    icd10_code = serializers.CharField(max_length=10, allow_blank=True, required=False)
    ai_sections = serializers.ListField(
        child=serializers.ChoiceField(TEXT_SECTIONS), required=False, max_length=len(TEXT_SECTIONS)
    )

    class Meta:
        model = Consultation
        fields: ClassVar[list[str]] = [
            *TEXT_SECTIONS,
            "icd10_code",
            *VITAL_FIELDS,
            "ai_sections",
            "version",
        ]

    def get_fields(self) -> dict[str, serializers.Field]:
        fields = super().get_fields()
        for name in VITAL_FIELDS:
            if name in fields:
                fields[name] = _vital_field(name)
        return fields


class ConsultationCreateSerializer(serializers.Serializer):
    """EF-33: from an appointment « En consultation », or from the record (patient only)."""

    patient = serializers.PrimaryKeyRelatedField(queryset=Patient.objects.all(), required=False)
    appointment = serializers.PrimaryKeyRelatedField(
        queryset=Appointment.objects.all(), required=False
    )

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if not attrs.get("patient") and not attrs.get("appointment"):
            raise serializers.ValidationError({"patient": [services.PATIENT_REQUIRED]})
        return attrs


class FinalizeSerializer(serializers.Serializer):
    version = serializers.IntegerField(min_value=1)


class ConsultationConflictErrorSerializer(serializers.Serializer):
    """HTTP 409 of the consultation endpoints: the standard error, plus `consultation_id` when
    the appointment already has one (RG-14), or `modified_by`/`modified_at` on a stale version
    (RG-26, D-23)."""

    code = serializers.CharField()
    message = serializers.CharField()
    fields = serializers.DictField(  # type: ignore[assignment]
        child=serializers.ListField(child=serializers.CharField())
    )
    consultation_id = serializers.UUIDField(required=False)
    modified_by = serializers.CharField(required=False)
    modified_at = serializers.DateTimeField(required=False)
