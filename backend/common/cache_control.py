"""Anti-caching default for every API response (ENF-01, OWASP ASVS 4.0.3 8.2.1, T-48).

API responses carry patient and clinical data: no browser or proxy cache may keep them.
A view that sets its own `Cache-Control` (PDF downloads, exports) keeps it.
"""

from collections.abc import Callable

from django.http import HttpRequest, HttpResponse


class NoStoreMiddleware:
    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        response = self.get_response(request)
        if not response.has_header("Cache-Control"):
            response["Cache-Control"] = "no-store"
        return response
