"""OpenAPI extensions (ENF-29), loaded by `CommonConfig.ready`.

`RoleFilteredFieldsMixin` serializers drop clinical fields for every role but the doctor
(RG-30). The schema is exported without any user, so it would lose them too and the generated
Angular client could not type the doctor's screens. The schema therefore documents the full
shape (what the doctor receives); the trimming still happens on every request.
"""

from typing import Any

from drf_spectacular.extensions import OpenApiSerializerExtension


class RoleFilteredSerializerExtension(OpenApiSerializerExtension):
    target_class = "common.serializers.RoleFilteredFieldsMixin"
    match_subclasses = True

    def map_serializer(self, auto_schema: Any, direction: Any) -> Any:
        serializer = self.target
        serializer.schema_full_view = True  # read by RoleFilteredFieldsMixin._sees_clinical
        serializer.__dict__.pop("fields", None)  # drop fields computed before the flag
        return auto_schema._map_serializer(serializer, direction, bypass_extensions=True)
