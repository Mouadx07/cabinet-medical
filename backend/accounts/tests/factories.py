from functools import cache

import factory
from django.contrib.auth.hashers import make_password
from factory.django import DjangoModelFactory

from accounts.models import Role, User

TEST_PASSWORD = "Medicab-Test-2026!"  # noqa: S105 - fictitious test credential


@cache
def _hashed(raw: str) -> str:
    """A real Argon2 hash, computed once per password and process: each Argon2 hash costs
    ~100 MB and tens of ms, and the tests create thousands of users. Logins still verify it."""
    return make_password(raw)


class UserFactory(DjangoModelFactory[User]):
    class Meta:
        model = User
        skip_postgeneration_save = True

    email = factory.Sequence(lambda n: f"utilisateur{n}@medicab.test")
    first_name = factory.Faker("first_name", locale="fr_FR")
    last_name = factory.Faker("last_name", locale="fr_FR")
    role = Role.MEDECIN
    password = factory.Transformer(TEST_PASSWORD, transform=_hashed)
