"""Purge of the fictitious test accounts (`seed --reset`, `purge_test_accounts`): delete what
nothing refers to, deactivate the rest (RG-27), never touch the audit log (RG-28)."""

from datetime import date
from io import StringIO
from typing import Any

import pytest
from django.core.management import call_command
from rest_framework_simplejwt.token_blacklist.models import OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken

from accounts.models import PasswordHistory, Role, User
from accounts.tests.factories import UserFactory
from audit.models import AuditAction, AuditEvent
from audit.services import log_login_success
from common.seed import run_seed
from common.seed_purge import is_test_account, purge_test_accounts
from scheduling.models import Appointment
from scheduling.tests.factories import AppointmentFactory
from settings_app.models import DoctorProfile

pytestmark = pytest.mark.django_db

PASSWORD = "Cabinet-Demo-Seed-2026"  # noqa: S105 - fictitious test credential
SEED_TODAY = date(2026, 12, 7)


def e2e_user(prefix: str = "medecin", role: str = Role.MEDECIN, **kwargs: object) -> User:
    return UserFactory.create(email=f"{prefix}-0a1b2c3d@e2e.medicab.test", role=role, **kwargs)


def audit_rows() -> list[dict[str, Any]]:
    return [dict(row) for row in AuditEvent.objects.order_by("id").values()]


@pytest.mark.parametrize(
    ("email", "expected"),
    [
        ("medecin-0a1b2c3d@e2e.medicab.test", True),
        ("Admin-FFFF0000@E2E.medicab.test", True),
        ("t12.secretaire@medicab.test", True),
        ("dr.benali@medicab.test", False),
        ("admin@medicab.test", False),
        ("t12.medecin@cabinet.ma", False),  # not a reserved .test domain: maybe a real mailbox
        ("medecin@e2e.medicab.test.ma", False),
        ("medecin@note2e.medicab.test", False),
        ("xt12.medecin@medicab.test", False),
    ],
)
def test_rg27_only_fictitious_test_accounts_are_matched(email: str, expected: bool) -> None:
    assert is_test_account(email) is expected


def test_rg27_unreferenced_test_account_is_deleted_with_its_history_and_tokens() -> None:
    user = e2e_user()
    PasswordHistory.objects.create(user=user, password_hash=user.password)
    RefreshToken.for_user(user)

    report = purge_test_accounts()

    assert report.deleted == [user.email]
    assert not User.objects.filter(pk=user.pk).exists()
    assert not PasswordHistory.objects.filter(user_id=user.pk).exists()


def test_rg28_test_account_in_the_audit_log_is_deactivated_and_its_events_kept() -> None:
    user = e2e_user()
    log_login_success(user)
    refresh = RefreshToken.for_user(user)
    before = audit_rows()
    version = user.version

    report = purge_test_accounts()

    user.refresh_from_db()
    assert report.deactivated == [user.email]
    assert not user.is_active
    assert user.version == version + 1  # RG-26: versioned like EF-09
    after = audit_rows()
    assert after[: len(before)] == before  # RG-28: nothing deleted nor updated
    appended = AuditEvent.objects.get(id=after[-1]["id"])
    assert appended.action == AuditAction.USER_DEACTIVATE
    assert appended.actor is None
    assert appended.resource_id == str(user.pk)
    pending = OutstandingToken.objects.filter(jti=refresh["jti"], blacklistedtoken__isnull=True)
    assert not pending.exists()  # RG-02: refresh tokens revoked


def test_rg27_test_doctor_with_appointments_is_deactivated_and_they_are_kept() -> None:
    doctor = e2e_user()
    DoctorProfile.objects.create(user=doctor, inpe="100000001")
    appointment = AppointmentFactory.create(doctor=doctor)

    report = purge_test_accounts()

    assert report.deactivated == [doctor.email]
    assert Appointment.objects.filter(pk=appointment.pk, doctor=doctor).exists()


def test_rg27_test_account_that_created_an_account_is_kept_deactivated() -> None:
    UserFactory.create(email="admin@medicab.test", role=Role.ADMIN)  # not the last active admin
    admin = e2e_user("admin", Role.ADMIN)
    UserFactory.create(email="cree-par-e2e@medicab.test", created_by=admin)  # hidden relation

    report = purge_test_accounts()

    assert report.deactivated == [admin.email]
    assert User.objects.filter(email="cree-par-e2e@medicab.test", is_active=True).exists()


def test_rg27_real_accounts_and_their_events_are_never_touched() -> None:
    real = UserFactory.create(email="dr.benali@medicab.test")
    lookalike = UserFactory.create(email="t12.medecin@cabinet.ma")
    log_login_success(real)
    log_login_success(lookalike)
    before = audit_rows()

    report = purge_test_accounts()

    assert not report.changed
    assert User.objects.filter(pk__in=[real.pk, lookalike.pk], is_active=True).count() == 2
    assert audit_rows() == before


def test_ef09_last_active_admin_is_left_active() -> None:
    admin = e2e_user("admin", Role.ADMIN)
    log_login_success(admin)

    report = purge_test_accounts()

    assert report.kept == [admin.email]
    admin.refresh_from_db()
    assert admin.is_active


def test_d69_last_active_manager_is_left_active() -> None:
    manager = UserFactory.create(
        email="gerant-0a1b2c3d@e2e.medicab.test", roles=[Role.MEDECIN, Role.RESPONSABLE]
    )
    log_login_success(manager)

    assert purge_test_accounts().kept == [manager.email]

    UserFactory.create(email="responsable@medicab.test", role=Role.RESPONSABLE)
    assert purge_test_accounts().deactivated == [manager.email]


def test_rg27_purge_limited_to_the_given_addresses() -> None:
    mine = e2e_user("secretaire", Role.SECRETAIRE)
    other = UserFactory.create(email="medecin-ffff0000@e2e.medicab.test")

    report = purge_test_accounts([mine.email.upper(), "dr.benali@medicab.test"])

    assert report.deleted == [mine.email]
    assert User.objects.filter(pk=other.pk).exists()


def test_rg27_purge_twice_changes_nothing() -> None:
    user = e2e_user()
    log_login_success(user)
    purge_test_accounts()
    before = audit_rows()

    report = purge_test_accounts()

    assert not report.changed
    assert audit_rows() == before


def test_rg27_purge_command_reports_and_takes_addresses() -> None:
    kept = UserFactory.create(email="medecin-ffff0000@e2e.medicab.test")
    gone = e2e_user()
    out = StringIO()

    call_command("purge_test_accounts", "--email", gone.email, stdout=out)

    assert "Comptes de test supprimés : 1" in out.getvalue()
    assert not User.objects.filter(pk=gone.pk).exists()
    assert User.objects.filter(pk=kept.pk).exists()


def test_t25_seed_reset_leaves_only_the_demo_doctors_active(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DEMO_PASSWORD", PASSWORD)
    monkeypatch.setenv("SEED_TODAY", SEED_TODAY.isoformat())
    signed_in = e2e_user()
    log_login_success(signed_in)
    never_used = e2e_user("medecin2")
    test_admin = e2e_user("admin", Role.ADMIN)
    log_login_success(test_admin)
    out = StringIO()

    call_command("seed", "--reset", stdout=out)

    active_doctors = User.objects.filter(roles__contains=[Role.MEDECIN], is_active=True)
    assert sorted(active_doctors.values_list("email", flat=True)) == [
        "dr.benali@medicab.test",
        "dr.elidrissi@medicab.test",
    ]
    assert not User.objects.filter(pk=never_used.pk).exists()
    assert not User.objects.get(pk=test_admin.pk).is_active  # admin@ is active by then
    assert "Purgés : 2 comptes de test désactivés" in out.getvalue()
    assert "Purgés : 1 comptes de test supprimés" in out.getvalue()
    assert not run_seed(PASSWORD, SEED_TODAY, reset=True).changed


def test_t25_seed_without_reset_keeps_test_accounts() -> None:
    user = e2e_user()

    run_seed(PASSWORD, SEED_TODAY)

    assert User.objects.filter(pk=user.pk, is_active=True).exists()
