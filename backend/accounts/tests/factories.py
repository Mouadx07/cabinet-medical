import factory
from factory.django import DjangoModelFactory

from accounts.models import Role, User

TEST_PASSWORD = "Medicab-Test-2026!"  # noqa: S105 - fictitious test credential


class UserFactory(DjangoModelFactory[User]):
    class Meta:
        model = User
        skip_postgeneration_save = True

    email = factory.Sequence(lambda n: f"utilisateur{n}@medicab.test")
    first_name = factory.Faker("first_name", locale="fr_FR")
    last_name = factory.Faker("last_name", locale="fr_FR")
    role = Role.MEDECIN
    password = factory.django.Password(TEST_PASSWORD)
