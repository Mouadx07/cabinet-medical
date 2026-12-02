"""Medical record API shapes (EF-19 → EF-24, D-15). Every field is clinical (RG-30, D-11)."""

from typing import ClassVar

from rest_framework import serializers

from common.locking import VersionedModelSerializer
from common.serializers import RoleFilteredFieldsMixin
from records.models import Allergy, Antecedent, CurrentTreatment

ENTRY_READ_ONLY = ["id", "patient", "is_archived", "created_at", "updated_at"]


class AntecedentSerializer(RoleFilteredFieldsMixin, VersionedModelSerializer):
    """An antecedent (EF-19). Clinical: doctor only (RG-30)."""

    class Meta:
        model = Antecedent
        fields: ClassVar[list[str]] = [
            *ENTRY_READ_ONLY,
            "type",
            "label",
            "date",
            "remark",
            "version",
        ]
        read_only_fields = ENTRY_READ_ONLY


class AllergySerializer(RoleFilteredFieldsMixin, VersionedModelSerializer):
    """A structured allergy (EF-20). Clinical: doctor only (RG-30)."""

    class Meta:
        model = Allergy
        fields: ClassVar[list[str]] = [
            *ENTRY_READ_ONLY,
            "substance",
            "dci_or_class",
            "type",
            "reaction",
            "severity",
            "version",
        ]
        read_only_fields = ENTRY_READ_ONLY


class CurrentTreatmentSerializer(RoleFilteredFieldsMixin, VersionedModelSerializer):
    """A current treatment (EF-21). Clinical: doctor only (RG-30)."""

    class Meta:
        model = CurrentTreatment
        fields: ClassVar[list[str]] = [
            *ENTRY_READ_ONLY,
            "medication",
            "dosage",
            "start_date",
            "end_date",
            "version",
        ]
        read_only_fields = ENTRY_READ_ONLY


class AntecedentsByTypeSerializer(serializers.Serializer):
    """EF-19: the four structured lists."""

    medical = AntecedentSerializer(many=True, read_only=True)
    surgical = AntecedentSerializer(many=True, read_only=True)
    family = AntecedentSerializer(many=True, read_only=True)
    habit = AntecedentSerializer(many=True, read_only=True)


class MedicalRecordSerializer(serializers.Serializer):
    patient_id = serializers.UUIDField(source="patient.pk", read_only=True)
    allergies = AllergySerializer(many=True, read_only=True)
    antecedents = AntecedentsByTypeSerializer(read_only=True)
    treatments = CurrentTreatmentSerializer(many=True, read_only=True)


class TimelineEntrySerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=["consultation", "document", "vitals"], read_only=True)
    id = serializers.CharField(read_only=True)
    date = serializers.DateTimeField(read_only=True)
    title = serializers.CharField(read_only=True)
    detail = serializers.CharField(read_only=True)


class TimelineQuerySerializer(serializers.Serializer):
    type = serializers.ChoiceField(
        choices=["consultation", "document", "vitals"],
        required=False,
        help_text="Ne garder qu’un type d’entrée (EF-22).",
    )


class VitalsQuerySerializer(serializers.Serializer):
    since = serializers.DateField(required=False, help_text="Mesures à partir de cette date.")


class VitalValueSerializer(serializers.Serializer):
    date = serializers.DateTimeField(read_only=True)
    value = serializers.DecimalField(max_digits=6, decimal_places=2, read_only=True)


class BloodPressureSerializer(serializers.Serializer):
    date = serializers.DateTimeField(read_only=True)
    systolic = serializers.IntegerField(read_only=True)
    diastolic = serializers.IntegerField(read_only=True)


class VitalsSeriesSerializer(serializers.Serializer):
    """EF-23: weight (kg), BMI, blood pressure (mmHg) and glycemia (g/L), oldest first."""

    weight = VitalValueSerializer(many=True, read_only=True)
    bmi = VitalValueSerializer(many=True, read_only=True)
    blood_pressure = BloodPressureSerializer(many=True, read_only=True)
    glycemia = VitalValueSerializer(many=True, read_only=True)
