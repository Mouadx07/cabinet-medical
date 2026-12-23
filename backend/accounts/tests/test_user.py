"""D-32: custom user model with e-mail login, set before the first migration."""

import pytest
from django.conf import settings
from django.contrib.auth import authenticate, get_user_model
from django.db import IntegrityError, transaction

from accounts.models import Role, User
from accounts.tests.factories import TEST_PASSWORD, UserFactory


def test_d32_auth_user_model_is_accounts_user_with_email_login():
    assert settings.AUTH_USER_MODEL == "accounts.User"
    assert get_user_model() is User
    assert User.USERNAME_FIELD == "email"


@pytest.mark.django_db
def test_d32_user_inherits_base_model_fields():
    user = UserFactory.create()

    assert user.version == 1
    assert user.created_at is not None
    assert hasattr(user, "updated_by")


@pytest.mark.django_db
def test_d32_email_is_normalized_and_unique_case_insensitive():
    user = User.objects.create_user(
        " Karim.Alaoui@Medicab.TEST ", TEST_PASSWORD, roles=[Role.MEDECIN]
    )

    assert user.email == "karim.alaoui@medicab.test"
    with pytest.raises(IntegrityError), transaction.atomic():
        User.objects.create_user("KARIM.ALAOUI@medicab.test", TEST_PASSWORD, roles=[Role.MEDECIN])


@pytest.mark.django_db
def test_d32_login_with_email_is_case_insensitive():
    user = UserFactory.create(email="salma.bennani@medicab.test")

    assert authenticate(email="Salma.Bennani@MEDICAB.test", password=TEST_PASSWORD) == user
    assert authenticate(email="salma.bennani@medicab.test", password="mauvais") is None  # noqa: S106


def test_d32_create_user_requires_email():
    with pytest.raises(ValueError, match="e-mail"):
        User.objects.create_user("", TEST_PASSWORD)


@pytest.mark.django_db
def test_argon2_is_default_password_hasher():
    user = UserFactory.create()

    assert settings.PASSWORD_HASHERS[0].endswith("Argon2PasswordHasher")
    assert user.password.startswith("argon2")


@pytest.mark.django_db
def test_d32_user_str_prefers_full_name():
    assert str(UserFactory.create(first_name="Karim", last_name="Alaoui")) == "Karim Alaoui"
    assert (
        str(UserFactory.create(first_name="", last_name="", email="x@medicab.test"))
        == "x@medicab.test"
    )
