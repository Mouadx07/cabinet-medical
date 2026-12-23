"""Account services: the guards that the API alone cannot reach (RG-04, D-14)."""

import pytest

from accounts import services
from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from audit.models import AuditAction, AuditEvent
from common.errors import BusinessRuleError

pytestmark = pytest.mark.django_db


def _deactivated_meanwhile(admin: User) -> User:
    """The acting admin's row is deactivated by someone else after its request began."""
    User.objects.filter(pk=admin.pk).update(is_active=False)
    return admin


def test_rg04_d14_last_active_admin_cannot_be_deactivated():
    actor = _deactivated_meanwhile(UserFactory.create(role=Role.ADMIN))
    last_admin = UserFactory.create(role=Role.ADMIN)

    with pytest.raises(BusinessRuleError) as raised:
        services.deactivate_user(actor, last_admin, 1)

    assert raised.value.get_codes() == "last_active_admin"
    last_admin.refresh_from_db()
    assert last_admin.is_active is True
    assert not AuditEvent.objects.filter(action=AuditAction.USER_DEACTIVATE).exists()


def test_d14_last_active_admin_role_cannot_change():
    actor = _deactivated_meanwhile(UserFactory.create(role=Role.ADMIN))
    last_admin = UserFactory.create(role=Role.ADMIN)

    with pytest.raises(BusinessRuleError) as raised:
        services.change_roles(actor, last_admin, 1, [Role.MEDECIN])

    assert raised.value.get_codes() == "last_active_admin"
    last_admin.refresh_from_db()
    assert last_admin.roles == [Role.ADMIN]


def test_d14_inactive_admins_do_not_count_as_remaining_admins():
    actor = _deactivated_meanwhile(UserFactory.create(role=Role.ADMIN))
    UserFactory.create(role=Role.ADMIN, is_active=False)
    last_admin = UserFactory.create(role=Role.ADMIN)

    with pytest.raises(BusinessRuleError):
        services.deactivate_user(actor, last_admin, 1)


def test_d14_non_admin_can_always_be_deactivated_by_an_admin():
    actor = UserFactory.create(role=Role.ADMIN)
    doctor = UserFactory.create(role=Role.MEDECIN)

    assert services.deactivate_user(actor, doctor, 1).is_active is False


def test_rg02_revoke_tokens_is_idempotent():
    from rest_framework_simplejwt.tokens import RefreshToken

    doctor = UserFactory.create(role=Role.MEDECIN)
    RefreshToken.for_user(doctor)
    RefreshToken.for_user(doctor)

    assert services.revoke_tokens(doctor) == 2
    assert services.revoke_tokens(doctor) == 0


def test_ef10_same_role_records_no_change_event():
    actor = UserFactory.create(role=Role.ADMIN)
    doctor = UserFactory.create(role=Role.MEDECIN)

    services.change_roles(actor, doctor, 1, [Role.MEDECIN])

    assert not AuditEvent.objects.filter(action=AuditAction.USER_ROLE_CHANGE).exists()
