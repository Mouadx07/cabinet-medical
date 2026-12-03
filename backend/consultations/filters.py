"""Consultation list filters: patient, doctor, status, appointment (RG-14: at most one)."""

import django_filters

from consultations.models import Consultation, ConsultationStatus


class ConsultationFilter(django_filters.FilterSet):
    patient = django_filters.UUIDFilter(field_name="patient_id")
    doctor = django_filters.UUIDFilter(field_name="doctor_id")
    appointment = django_filters.UUIDFilter(field_name="appointment_id")
    status = django_filters.ChoiceFilter(choices=ConsultationStatus.choices)

    class Meta:
        model = Consultation
        fields = ["patient", "doctor", "status", "appointment"]
