"""T-58: the perf dataset of cahier §8.3 (`make perf-up`), here at a small scale."""

from collections import defaultdict
from datetime import date, timedelta
from io import StringIO
from itertools import pairwise

import pytest
from django.core.management import CommandError, call_command
from django.utils import timezone

from common.models import YearlyCounter
from common.seed import PATIENT_COUNTER_KEY, SeedError, SeedReport, seed_settings, seed_staff
from common.seed_agenda import HISTORY_DAYS
from common.seed_perf import FILE_PREFIX, PERF_YEAR, run_seed_perf
from consultations.models import Consultation, ConsultationStatus
from patients.models import Patient
from scheduling.models import (
    FINAL_STATUSES,
    Appointment,
    AppointmentStatus,
    AppointmentStatusHistory,
)

pytestmark = pytest.mark.django_db

PASSWORD = "Cabinet-Demo-Seed-2026"  # noqa: S105 - fictitious test credential
TODAY = date(2026, 12, 7)
SIZES = {"patients": 60, "appointments": 300, "consultations": 180}


@pytest.fixture
def demo() -> None:
    """What the perf seed needs from `make seed`: the staff and the appointment types (the
    whole demo seed takes minutes and adds nothing the perf seed reads)."""
    report = SeedReport()
    seed_settings(seed_staff(PASSWORD, report), report)


@pytest.fixture
def perf(demo: None) -> None:
    run_seed_perf(TODAY, **SIZES)


def _perf_appointments() -> list[Appointment]:
    return list(Appointment.objects.filter(patient__file_number__startswith=FILE_PREFIX))


def test_enf11_perf_seed_builds_the_requested_volumes(demo: None) -> None:
    report = run_seed_perf(TODAY, **SIZES)

    assert report.created["patients"] == 60
    assert report.created["rendez-vous"] == 300
    assert report.created["consultations"] == 180
    assert Patient.objects.filter(file_number__startswith=FILE_PREFIX).count() == 60
    assert len(_perf_appointments()) == 300
    assert Consultation.objects.filter(patient__file_number__startswith=FILE_PREFIX).count() == 180


def test_enf11_perf_seed_is_idempotent(perf: None) -> None:
    counts = (Patient.objects.count(), Appointment.objects.count(), Consultation.objects.count())
    history = AppointmentStatusHistory.objects.count()

    report = run_seed_perf(TODAY, **SIZES)

    assert not any(report.created.values())
    assert (
        Patient.objects.count(),
        Appointment.objects.count(),
        Consultation.objects.count(),
    ) == counts
    assert AppointmentStatusHistory.objects.count() == history


@pytest.mark.usefixtures("perf")
def test_rg08_rg11_perf_appointments_never_overlap() -> None:
    by_doctor: dict[object, list[Appointment]] = defaultdict(list)
    by_patient: dict[object, list[Appointment]] = defaultdict(list)
    for appointment in Appointment.objects.exclude(status=AppointmentStatus.CANCELLED):
        by_doctor[appointment.doctor_id].append(appointment)
        by_patient[appointment.patient_id].append(appointment)
    for group in (*by_doctor.values(), *by_patient.values()):
        ordered = sorted(group, key=lambda a: a.start)
        for before, after in pairwise(ordered):
            assert before.end <= after.start


@pytest.mark.usefixtures("perf")
def test_rg12_perf_appointments_are_past_with_a_final_status_before_the_demo_window() -> None:
    window_start = TODAY - timedelta(days=HISTORY_DAYS)
    for appointment in _perf_appointments():
        assert appointment.status in FINAL_STATUSES
        assert timezone.localtime(appointment.start).date() < window_start
        if appointment.status == AppointmentStatus.CANCELLED:
            assert appointment.cancel_reason
        steps = list(
            appointment.status_history.order_by("changed_at", "id").values_list(
                "to_status", flat=True
            )
        )
        assert steps[0] == AppointmentStatus.SCHEDULED
        assert steps[-1] == appointment.status


@pytest.mark.usefixtures("perf")
def test_rg16_perf_consultations_are_finalized_one_per_done_appointment() -> None:
    done = {a.pk for a in _perf_appointments() if a.status == AppointmentStatus.DONE}
    consultations = Consultation.objects.filter(patient__file_number__startswith=FILE_PREFIX)

    assert {c.appointment_id for c in consultations} == done
    for consultation in consultations:
        assert consultation.status == ConsultationStatus.FINALIZED
        assert consultation.finalized_at is not None
        assert consultation.systolic is not None
        assert consultation.diastolic is not None
        assert consultation.systolic > consultation.diastolic


@pytest.mark.usefixtures("perf")
def test_rg07_perf_seed_moves_the_2024_counter_past_its_numbers() -> None:
    counter = YearlyCounter.objects.get(key=PATIENT_COUNTER_KEY, year=PERF_YEAR)

    assert counter.last_value == 60


@pytest.mark.usefixtures("perf")
def test_rg06_ef66_perf_patients_have_valid_cins_and_get_no_reminder() -> None:
    patients = list(Patient.objects.filter(file_number__startswith=FILE_PREFIX))
    cins = [p.cin for p in patients if p.cin]

    assert cins and len(cins) == len(set(cins))
    for patient in patients:
        patient.clean_fields(exclude=["search_text"])
        assert not patient.reminder_consent
        assert patient.email == ""


def test_seed_perf_refuses_without_the_demo_seed() -> None:
    with pytest.raises(CommandError, match="make perf-up"):
        call_command("seed_perf", "--patients=10", "--appointments=20", "--consultations=10")

    assert not Patient.objects.exists()


def test_seed_perf_refuses_more_consultations_than_appointments(demo: None) -> None:
    with pytest.raises(SeedError, match="ne peut pas dépasser"):
        run_seed_perf(TODAY, patients=10, appointments=20, consultations=21)


def test_enf11_seed_perf_command_reports_then_says_nothing_changed(
    demo: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SEED_TODAY", TODAY.isoformat())
    args = ("seed_perf", "--patients=20", "--appointments=40", "--consultations=20")
    first, second = StringIO(), StringIO()

    call_command(*args, stdout=first)
    call_command(*args, stdout=second)

    assert "Créés : 40 rendez-vous" in first.getvalue()
    assert "rien n’a changé" in second.getvalue()
