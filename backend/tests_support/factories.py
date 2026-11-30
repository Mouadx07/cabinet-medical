import factory
from factory.django import DjangoModelFactory

from tests_support.models import Gadget


class GadgetFactory(DjangoModelFactory[Gadget]):
    class Meta:
        model = Gadget

    name = factory.Sequence(lambda n: f"Gadget {n}")
    color = "bleu"
