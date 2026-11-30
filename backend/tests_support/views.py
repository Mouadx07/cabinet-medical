from drf_spectacular.utils import extend_schema
from rest_framework import mixins, serializers, viewsets
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import Role
from common.locking import VersionedModelSerializer
from common.permissions import HasAction
from common.serializers import RoleFilteredFieldsMixin
from tests_support.models import Gadget, Memo, Person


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
    # Test-only plumbing endpoint (locking, errors, pagination): any logged-in user.
    permission_classes = [IsAuthenticated]


class CrashView(APIView):
    """Raises an unexpected error to test the generic 500 (ENF-10)."""

    permission_classes = [IsAuthenticated]

    @extend_schema(responses={500: None})
    def get(self, request: Request) -> Response:
        raise RuntimeError("secret internal detail: /srv/app/settings.py line 42")


# --- T-10: probes wired to real matrix actions, one per permission kind (D-08) -------------


class AccountsProbeView(APIView):
    """`accounts.manage`: yes for the Admin, no for everyone else."""

    permission_classes = [HasAction("accounts.manage")]

    @extend_schema(responses={200: None})
    def get(self, request: Request) -> Response:
        return Response({"ok": True})

    @extend_schema(responses={201: None})
    def post(self, request: Request) -> Response:
        return Response({"ok": True}, status=201)


class AuditProbeView(APIView):
    """`audit.view`: read for the Responsable and the Admin (GET only)."""

    permission_classes = [HasAction("audit.view")]

    @extend_schema(responses={200: None})
    def get(self, request: Request) -> Response:
        return Response({"ok": True})

    @extend_schema(responses={201: None})
    def post(self, request: Request) -> Response:
        return Response({"ok": True}, status=201)


class UnmappedView(APIView):
    """Default permission, no `permission_actions`: must be denied (fail closed)."""

    @extend_schema(responses={200: None})
    def get(self, request: Request) -> Response:
        return Response({"ok": True})


class MemoSerializer(RoleFilteredFieldsMixin, VersionedModelSerializer):
    class Meta:
        model = Memo
        fields = ["id", "doctor", "title", "diagnosis", "version"]
        read_only_fields = ["id", "doctor"]


class _MemoViewSet(mixins.RetrieveModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet):
    queryset = Memo.objects.all()
    serializer_class = MemoSerializer


class DraftMemoViewSet(_MemoViewSet):
    """`clinical_drafts.edit`: author (the doctor who owns the memo)."""

    permission_actions = {
        "retrieve": "clinical_drafts.edit",
        "update": "clinical_drafts.edit",
        "partial_update": "clinical_drafts.edit",
    }


class AgendaMemoViewSet(_MemoViewSet):
    """`appointments.manage`: own for the doctor, yes for the secretary."""

    permission_actions = {
        "retrieve": "appointments.manage",
        "update": "appointments.manage",
        "partial_update": "appointments.manage",
    }


class EmbeddedPersonSerializer(RoleFilteredFieldsMixin, serializers.ModelSerializer):
    class Meta:
        model = Person
        fields = ["id", "first_name", "last_name", "file_number", "phone"]
        role_field_whitelist = {Role.RESPONSABLE: ["first_name", "last_name", "file_number"]}
