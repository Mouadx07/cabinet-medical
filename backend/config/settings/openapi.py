"""Settings used only to export the OpenAPI schema (`make api-client`, ENF-29).

The export reads the URL conf and serializers; it opens no database or cache connection.
"""

from .base import *

SECRET_KEY = "openapi-export-only-not-a-secret"  # noqa: S105
