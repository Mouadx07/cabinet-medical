"""Appointment API shapes (EF-25 → EF-32).

The patient embedded in an appointment carries only its id, file number, first and last name,
for every role that sees the agenda (D-10: the Responsable sees nothing more). The reason is
administrative text (D-11), so no field of an appointment is clinical.
"""

from typing import Any

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from accounts.models import Role, User
from billing.models import InvoiceStatus
from common.permissions_matrix import Perm, permission_for
from common.serializers import RoleFilteredFieldsMixin
from patients.models import Patient
from predictions.services import RISK_CHOICES
from scheduling.models import Appointment, AppointmentStatusHistory
from settings_app.models import MAX_DURATION, MIN_DURATION, AppointmentType


def _full_name(user: User | None) -> str | None:
    if user is None:
        return None
    return str(user.get_full_name() or user.email)


class AppointmentPatientSerializer(serializers.ModelSerializer):
    class Meta:
        model = Patient
        fields = ["id", "file_number", "first_name", "last_name"]
        read_only_fields = fields


class AppointmentSerializer(serializers.ModelSerializer):
    patient = AppointmentPatientSerializer(read_only=True)
    doctor_name = serializers.SerializerMethodField()
    type_label = serializers.CharField(source="type.label", read_only=True)
    type_color = serializers.CharField(source="type.color", read_only=True)
    duration = serializers.IntegerField(read_only=True, help_text="Durée en minutes")

    class Meta:
        model = Appointment
        fields = [
            "id",
            "patient",
            "doctor",
            "doctor_name",
            "type",
            "type_label",
            "type_color",
            "start",
            "end",
            "duration",
            "reason",
            "status",
            "cancel_reason",
            "arrived_at",
            "called_at",
            "created_at",
            "updated_at",
            "version",
        ]
        read_only_fields = fields

    @extend_schema_field(serializers.CharField())
    def get_doctor_name(self, appointment: Appointment) -> str | None:
        return _full_name(appointment.doctor)


class AppointmentInvoiceSerializer(serializers.Serializer):
    """The latest live invoice (neither cancelled nor archived, D-54) of the appointment's
    consultation (waiting room)."""

    id = serializers.UUIDField()
    number = serializers.CharField(allow_null=True, help_text="FAC-AAAA-NNNNN ; null en brouillon")
    status = serializers.ChoiceField(choices=InvoiceStatus.choices)
    status_label = serializers.CharField()


class CalendarAppointmentSerializer(RoleFilteredFieldsMixin, AppointmentSerializer):
    """A calendar row (EF-25), plus for the roles that run the waiting room and may read
    billing (§3.2: médecin, secrétaire) the consultation id and its invoice: the waiting
    room's « Facturé » / « Créer la facture » (EF-31, mockup SalleAttente). Fields absent,
    not null, for the other roles. Reads the annotations of `services.with_billing`."""

    consultation = serializers.SerializerMethodField()
    invoice = serializers.SerializerMethodField()

    class Meta(AppointmentSerializer.Meta):
        fields = [
            *AppointmentSerializer.Meta.fields,
            "consultation",
            "invoice",
        ]
        read_only_fields = fields

    def get_fields(self) -> dict[str, serializers.Field]:
        fields = super().get_fields()
        if getattr(self, "schema_full_view", False):
            return fields  # OpenAPI export (common.schema_extensions), never a request
        user = getattr(self.context.get("request"), "user", None)
        # The board's users (waiting_room.manage) who may read billing; not the Responsable
        # (D-10: the agenda shows them nothing more) nor the administrator.
        if (
            permission_for(user, "waiting_room.manage") != Perm.YES
            or permission_for(user, "billing.view") == Perm.NO
        ):
            fields.pop("consultation", None)
            fields.pop("invoice", None)
        return fields

    @extend_schema_field(serializers.UUIDField(allow_null=True))
    def get_consultation(self, appointment: Appointment) -> Any:
        return getattr(appointment, "billing_consultation_id", None)

    @extend_schema_field(AppointmentInvoiceSerializer(allow_null=True))
    def get_invoice(self, appointment: Appointment) -> dict[str, Any] | None:
        invoice_id = getattr(appointment, "billing_invoice_id", None)
        if invoice_id is None:
            return None
        status = appointment.billing_invoice_status  # type: ignore[attr-defined]
        return {
            "id": str(invoice_id),
            "number": appointment.billing_invoice_number,  # type: ignore[attr-defined]
            "status": status,
            "status_label": str(InvoiceStatus(status).label),
        }


class StatusHistorySerializer(serializers.ModelSerializer):
    changed_by_name = serializers.SerializerMethodField()

    class Meta:
        model = AppointmentStatusHistory
        fields = ["from_status", "to_status", "changed_by", "changed_by_name", "changed_at"]
        read_only_fields = fields

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_changed_by_name(self, entry: AppointmentStatusHistory) -> str | None:
        return _full_name(entry.changed_by)


class AppointmentDetailSerializer(AppointmentSerializer):
    """One appointment with its status history (EF-30)."""

    history = StatusHistorySerializer(source="status_history", many=True, read_only=True)

    class Meta(AppointmentSerializer.Meta):
        fields = [*AppointmentSerializer.Meta.fields, "history"]
        read_only_fields = fields


def _doctors() -> Any:
    return User.objects.filter(roles__contains=[Role.MEDECIN])


class _Duration(serializers.IntegerField):
    def __init__(self, **kwargs: Any) -> None:
        super().__init__(
            min_value=MIN_DURATION,
            max_value=MAX_DURATION,
            help_text="Durée en minutes, de 5 à 120 par pas de 5 (RG-10)",
            **kwargs,
        )

    def to_internal_value(self, data: Any) -> int:
        value = int(super().to_internal_value(data))
        if value % 5:
            raise serializers.ValidationError("La durée doit être un multiple de 5 minutes.")
        return value


class AppointmentCreateSerializer(serializers.Serializer):
    patient = serializers.PrimaryKeyRelatedField(queryset=Patient.objects.all())
    doctor = serializers.PrimaryKeyRelatedField(queryset=_doctors())
    type = serializers.PrimaryKeyRelatedField(queryset=AppointmentType.objects.all())
    start = serializers.DateTimeField()
    duration = _Duration(
        required=False,
    )
    reason = serializers.CharField(
        max_length=255,
        allow_blank=True,
        required=False,
        default="",
        help_text="Motif administratif, sans détail médical",
    )


class AppointmentUpdateSerializer(serializers.Serializer):
    """EF-28: any subset of these fields; `version` is required (RG-26)."""

    version = serializers.IntegerField(min_value=1)
    doctor = serializers.PrimaryKeyRelatedField(queryset=_doctors(), required=False)
    type = serializers.PrimaryKeyRelatedField(
        queryset=AppointmentType.objects.all(), required=False
    )
    start = serializers.DateTimeField(required=False)
    duration = _Duration(required=False)
    reason = serializers.CharField(max_length=255, allow_blank=True, required=False)


class CancelSerializer(serializers.Serializer):
    version = serializers.IntegerField(min_value=1)
    reason = serializers.CharField(max_length=255, help_text="Motif d’annulation (EF-29)")


class DayClosingQuerySerializer(serializers.Serializer):
    date = serializers.DateField(
        required=False, help_text="Jour à clôturer (aujourd’hui par défaut)"
    )
    doctor = serializers.UUIDField(required=False)


class DayClosingItemSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    version = serializers.IntegerField(min_value=1)


class DayClosingSerializer(serializers.Serializer):
    items = DayClosingItemSerializer(many=True, allow_empty=False)


class CalendarQuerySerializer(serializers.Serializer):
    start = serializers.DateField(help_text="Premier jour (inclus)")
    end = serializers.DateField(help_text="Dernier jour (inclus), au plus 42 jours (D-48)")
    doctor = serializers.UUIDField(required=False)


class AppointmentCalendarQuerySerializer(CalendarQuerySerializer):
    risk = serializers.ChoiceField(
        choices=RISK_CHOICES,
        required=False,
        help_text="Niveau de risque d’absence prévu (EF-74), Médecin et Secrétaire",
    )


class AvailabilityQuerySerializer(CalendarQuerySerializer):
    doctor = serializers.UUIDField()


class IntervalSerializer(serializers.Serializer):
    start = serializers.DateTimeField()
    end = serializers.DateTimeField()


class AvailabilityDaySerializer(serializers.Serializer):
    date = serializers.DateField()
    open = IntervalSerializer(many=True, help_text="Créneaux d’ouverture, hors pause")
    closed_reason = serializers.CharField(
        allow_null=True,
        help_text="clinic_closed, doctor_on_leave ou outside_opening_hours quand le jour est fermé",
    )
    busy = IntervalSerializer(many=True, help_text="Rendez-vous non annulés du médecin")


class AvailabilitySerializer(serializers.Serializer):
    days = AvailabilityDaySerializer(many=True)


class AgendaAppointmentTypeSerializer(serializers.ModelSerializer):
    """Active appointment types offered when booking (EF-26, EF-61)."""

    class Meta:
        model = AppointmentType
        fields = ["id", "label", "default_duration", "color"]
        read_only_fields = fields


class AgendaDoctorSerializer(serializers.Serializer):
    """An active doctor of the agenda: filter and booking field (EF-25, EF-26)."""

    id = serializers.UUIDField(read_only=True)
    full_name = serializers.CharField(source="get_full_name", read_only=True)


class SlotSuggestionSerializer(serializers.Serializer):
    start = serializers.DateTimeField()
    end = serializers.DateTimeField()


class AppointmentConflictErrorSerializer(serializers.Serializer):
    """HTTP 409 of the appointment endpoints: the standard error, plus `suggestions` (the next
    free slots, EF-27) when a slot is refused, or `modified_by`/`modified_at` on a stale
    version (RG-26, D-23)."""

    code = serializers.CharField()
    message = serializers.CharField()
    fields = serializers.DictField(  # type: ignore[assignment]
        child=serializers.ListField(child=serializers.CharField())
    )
    suggestions = SlotSuggestionSerializer(many=True, required=False)
    modified_by = serializers.CharField(required=False)
    modified_at = serializers.DateTimeField(required=False)
