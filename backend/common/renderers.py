"""Renderers of the file endpoints (PDF and CSV exports, attachment download).

The file itself is returned as a plain `HttpResponse`; these renderers only let DRF's content
negotiation accept a client asking for that file type. An error raised before the file is
ready is still answered in the standard JSON format (the coding conventions §5), with a JSON content type.
"""

from typing import Any

from rest_framework.renderers import BaseRenderer, JSONRenderer


class JSONErrorFileRenderer(BaseRenderer):
    charset = None

    def render(
        self, data: Any, accepted_media_type: Any = None, renderer_context: Any = None
    ) -> Any:
        response = (renderer_context or {}).get("response")
        if response is not None:
            response["Content-Type"] = "application/json"
        return JSONRenderer().render(data)


class PDFRenderer(JSONErrorFileRenderer):
    media_type = "application/pdf"
    format = "pdf"


class AnyFileRenderer(JSONErrorFileRenderer):
    """Any requested type (`image/png`, `application/octet-stream`…): the download decides."""

    media_type = "*/*"
    format = "file"


class CSVRenderer(JSONErrorFileRenderer):
    media_type = "text/csv"
    format = "csv"
