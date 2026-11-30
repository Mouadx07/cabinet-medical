import factory
from factory.django import DjangoModelFactory

from tests_support.models import Gadget, Memo, Person


class GadgetFactory(DjangoModelFactory[Gadget]):
    class Meta:
        model = Gadget

    name = factory.Sequence(lambda n: f"Gadget {n}")
    color = "bleu"


class MemoFactory(DjangoModelFactory[Memo]):
    class Meta:
        model = Memo

    doctor = factory.SubFactory("accounts.tests.factories.UserFactory")
    title = factory.Sequence(lambda n: f"Note {n}")
    diagnosis = "Angine"


class PersonFactory(DjangoModelFactory[Person]):
    class Meta:
        model = Person

    first_name = "Amina"
    last_name = "Tazi"
    file_number = factory.Sequence(lambda n: f"P-{n:05d}")
    phone = "0612345678"
