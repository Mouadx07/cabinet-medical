"""Field-level filtering by role (RG-30, D-10, D-11)."""

from typing import Any, ClassVar

from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied

from common.clinical import clinical_fields_for
from common.permissions_matrix import Perm, permission_for

CLINICAL_ACTION = "records.view_clinical"


class RoleFilteredFieldsMixin(serializers.Serializer):
    """Removes fields the requesting role may not see — they are absent, not null.

    - Clinical fields (registered in `common.clinical.CLINICAL_FIELDS` for `Meta.model`) are
      only for roles allowed `records.view_clinical` in the matrix — the doctor (RG-30).
      Anyone else who *sends* one gets 403: per §3.2 they have no
      right to write clinical data, so the request is refused rather than silently trimmed.
    - `Meta.role_field_whitelist = {Role.RESPONSABLE: [...]}` keeps only the listed fields for
      that role, e.g. a patient embedded in the agenda or an invoice (D-10).

    Without a request in the context the serializer fails closed (treated as a non-doctor).
    """

    role_field_whitelist: ClassVar[dict[str, list[str]]] = {}

    def _user(self) -> Any:
        return getattr(self.context.get("request"), "user", None)

    def _role(self) -> str | None:
        user = self._user()
        return getattr(user, "role", None) if getattr(user, "is_authenticated", False) else None

    def _sees_clinical(self) -> bool:
        if getattr(self, "schema_full_view", False):
            return True  # OpenAPI export only (common.schema_extensions), never a request
        # The rule lives in the matrix (§3.2 "Lire le dossier clinique"), not here.
        return permission_for(self._user(), CLINICAL_ACTION) == Perm.YES

    def _clinical_fields(self) -> tuple[str, ...]:
        meta = getattr(self, "Meta", None)
        model = getattr(meta, "model", None)
        return clinical_fields_for(model._meta.label_lower) if model is not None else ()

    def get_fields(self) -> dict[str, serializers.Field]:
        fields = super().get_fields()
        role = self._role()
        if not self._sees_clinical():
            for name in self._clinical_fields():
                fields.pop(name, None)
        meta = getattr(self, "Meta", None)
        whitelist = getattr(meta, "role_field_whitelist", self.role_field_whitelist)
        if role in whitelist:
            allowed = set(whitelist[role])
            fields = {name: field for name, field in fields.items() if name in allowed}
        return fields

    def to_internal_value(self, data: Any) -> Any:
        sent = set(data.keys()) if hasattr(data, "keys") else set()
        if sent & set(self._clinical_fields()) and not self._sees_clinical():
            raise PermissionDenied()
        return super().to_internal_value(data)
