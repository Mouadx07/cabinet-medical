from drf_spectacular.utils import extend_schema
from rest_framework import mixins, viewsets
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from common.locking import VersionedModelSerializer
from tests_support.models import Gadget


class GadgetSerializer(VersionedModelSerializer):
    class Meta:
        model = Gadget
        fields = ["id", "name", "color", "version", "created_at", "updated_at"]
        read_only_fields = ["id", "created_at", "updated_at"]


class GadgetViewSet(
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.RetrieveModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    queryset = Gadget.objects.order_by("created_at", "id")
    serializer_class = GadgetSerializer


class CrashView(APIView):
    """Raises an unexpected error to test the generic 500 (ENF-10)."""

    @extend_schema(responses={500: None})
    def get(self, request: Request) -> Response:
        raise RuntimeError("secret internal detail: /srv/app/settings.py line 42")
