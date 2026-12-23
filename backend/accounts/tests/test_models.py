"""T-08 model layer: roles, phone, lockout state, password policy and history (RG-03, D-34)."""

from datetime import timedelta

import pytest
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.utils import timezone

from accounts.models import PASSWORD_HISTORY_SIZE, PasswordHistory, Role, User
from accounts.tests.factories import TEST_PASSWORD, UserFactory

pytestmark = pytest.mark.django_db

PASSWORDS = ["Ordonnance-Bleue-41", "Stethoscope-Vert-52", "Cabinet-Rouge-63", "Agenda-Jaune-74"]


def _set_password(user: User, raw: str) -> None:
    user.set_password(raw)
    user.save()


# --- Roles (cahier §11: "rôle parmi 4 valeurs") ------------------------------------------


def test_t08_role_has_exactly_the_four_cahier_values():
    assert set(Role.values) == {"MEDECIN", "SECRETAIRE", "RESPONSABLE", "ADMIN"}


def test_t08_role_outside_the_four_values_is_rejected_by_the_database():
    with pytest.raises(IntegrityError), transaction.atomic():
        UserFactory.create(role="DIRECTEUR")


def test_t08_new_user_defaults_active_not_locked_no_forced_change():
    user = UserFactory.create()

    assert user.is_active is True
    assert user.must_change_password is False
    assert user.failed_login_attempts == 0
    assert user.locked_until is None
    assert user.is_locked is False


def test_t08_create_superuser_is_an_active_admin():
    admin = User.objects.create_superuser("admin@medicab.test", TEST_PASSWORD)

    assert admin.roles == [Role.ADMIN]
    assert admin.is_active is True


def test_t08_is_locked_only_while_locked_until_is_in_the_future():
    user = UserFactory.create(locked_until=timezone.now() + timedelta(minutes=10))
    assert user.is_locked is True

    user.locked_until = timezone.now() - timedelta(seconds=1)
    assert user.is_locked is False


# --- Phone (RG-06 format, optional) -------------------------------------------------------


@pytest.mark.parametrize("phone", ["", "0612345678", "+212612345678", "0522123456", "0712345678"])
def test_rg06_user_phone_is_optional_and_accepts_moroccan_formats(phone):
    UserFactory.build(phone=phone).full_clean(exclude=["password"])


@pytest.mark.parametrize("phone", ["0812345678", "061234567", "+33612345678", "06123456789", "abc"])
def test_rg06_user_phone_rejects_malformed_numbers(phone):
    with pytest.raises(ValidationError) as excinfo:
        UserFactory.build(phone=phone).full_clean(exclude=["password"])

    assert "phone" in excinfo.value.message_dict


# --- Password policy (RG-03) ---------------------------------------------------------------


def test_rg03_password_shorter_than_12_characters_is_rejected():
    with pytest.raises(ValidationError) as excinfo:
        validate_password("Court-1234a")  # 11 characters

    assert "password_too_short" in {error.code for error in excinfo.value.error_list}


def test_rg03_password_of_12_characters_is_accepted():
    validate_password("Cabinet-2026")  # exactly 12, not common


def test_rg03_common_password_is_rejected():
    with pytest.raises(ValidationError) as excinfo:
        validate_password("password1234")

    assert "password_too_common" in {error.code for error in excinfo.value.error_list}


def test_rg03_password_is_hashed_with_argon2():
    user = UserFactory.create()
    _set_password(user, PASSWORDS[0])

    assert user.password.startswith("argon2")
    assert PasswordHistory.recent_hashes(user)[0].startswith("argon2")


@pytest.mark.parametrize("age", range(PASSWORD_HISTORY_SIZE))
def test_rg03_d34_any_of_the_last_3_passwords_is_rejected(age):
    user = UserFactory.create()
    for raw in PASSWORDS[:3]:
        _set_password(user, raw)
    reused = PASSWORDS[2 - age]  # age 0 = current password, 2 = the oldest kept one

    with pytest.raises(ValidationError) as excinfo:
        validate_password(reused, user)

    assert "password_reused" in {error.code for error in excinfo.value.error_list}


def test_rg03_d34_password_older_than_the_last_3_is_accepted_again():
    user = UserFactory.create()  # factory password = TEST_PASSWORD, already history entry #1
    for raw in PASSWORDS[:3]:
        _set_password(user, raw)

    validate_password(TEST_PASSWORD, user)


def test_rg03_history_validator_ignores_a_user_not_yet_saved():
    validate_password(PASSWORDS[0], UserFactory.build())


# --- Password history (D-34) ---------------------------------------------------------------


def test_d34_first_password_set_at_creation_enters_history():
    user = User.objects.create_user("nouveau@medicab.test", PASSWORDS[0], roles=[Role.SECRETAIRE])

    assert PasswordHistory.objects.filter(user=user).count() == 1
    assert PasswordHistory.recent_hashes(user) == [user.password]


def test_d34_history_keeps_only_the_last_3_hashes_newest_first():
    user = User.objects.create_user("nouveau@medicab.test", PASSWORDS[0], roles=[Role.SECRETAIRE])
    hashes = [user.password]
    for raw in PASSWORDS[1:]:
        _set_password(user, raw)
        hashes.append(user.password)

    assert PasswordHistory.objects.filter(user=user).count() == PASSWORD_HISTORY_SIZE
    assert PasswordHistory.recent_hashes(user) == hashes[::-1][:PASSWORD_HISTORY_SIZE]


def test_d34_saving_without_a_password_change_adds_no_history():
    user = UserFactory.create()
    before = PasswordHistory.objects.filter(user=user).count()

    user.first_name = "Nadia"
    user.save()

    assert PasswordHistory.objects.filter(user=user).count() == before


def test_d34_set_password_then_save_update_fields_records_history():
    user = UserFactory.create()
    user.set_password(PASSWORDS[1])
    user.save(update_fields=["password", "updated_at"])

    assert PasswordHistory.recent_hashes(user)[0] == user.password


def test_d34_save_update_fields_without_password_records_nothing():
    user = UserFactory.create()
    before = PasswordHistory.recent_hashes(user)
    user.set_password(PASSWORDS[1])  # not written by the save below

    user.save(update_fields=["first_name"])

    assert PasswordHistory.recent_hashes(user) == before


def test_d34_unusable_password_is_not_recorded():
    user = UserFactory.create()
    before = PasswordHistory.objects.filter(user=user).count()

    user.set_unusable_password()
    user.save()

    assert PasswordHistory.objects.filter(user=user).count() == before
