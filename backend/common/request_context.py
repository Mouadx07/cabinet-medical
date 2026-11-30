"""Request id and client IP of the current request (ENF-23, D-22), for the audit log.

`RequestContextMiddleware` stores both in context variables so that services can call
`audit.log()` without passing the request around.

- Request id: the `X-Request-ID` sent by the Angular interceptor when it is well formed,
  otherwise a new one. Echoed in the response.
- Client IP (D-22): nginx sends `X-Real-IP`. It is trusted only when the direct peer
  (`REMOTE_ADDR`) is one of `settings.TRUSTED_PROXIES` (IPs, networks or host names; the
  default is the `nginx` service). Anything else uses `REMOTE_ADDR`: a spoofed header sent
  straight to the backend is ignored.
"""

import ipaddress
import re
import socket
import time
import uuid
from collections.abc import Callable
from contextvars import ContextVar
from typing import Any

from django.conf import settings
from django.http import HttpRequest, HttpResponse

REQUEST_ID_HEADER = "X-Request-ID"
_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9-]{8,64}$")
_RESOLVE_TTL_SECONDS = 60.0

_request_id: ContextVar[str] = ContextVar("medicab_request_id", default="")
_client_ip: ContextVar[str | None] = ContextVar("medicab_client_ip", default=None)

type _Network = ipaddress.IPv4Network | ipaddress.IPv6Network
_resolved: dict[str, tuple[float, list[_Network]]] = {}


def current_request_id() -> str:
    return _request_id.get()


def current_client_ip() -> str | None:
    return _client_ip.get()


def _valid_ip(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return str(ipaddress.ip_address(value.strip()))
    except ValueError:
        return None


def _resolve(host: str) -> list[_Network]:
    """Addresses of a host name, cached for a minute. Unresolvable → trusts nothing."""
    now = time.monotonic()
    cached = _resolved.get(host)
    if cached and now - cached[0] < _RESOLVE_TTL_SECONDS:
        return cached[1]
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError:
        networks: list[_Network] = []
    else:
        networks = [ipaddress.ip_network(info[4][0]) for info in infos]
    _resolved[host] = (now, networks)
    return networks


def _trusted_networks() -> list[_Network]:
    networks: list[_Network] = []
    for entry in getattr(settings, "TRUSTED_PROXIES", []):
        entry = entry.strip()
        if not entry:
            continue
        try:
            networks.append(ipaddress.ip_network(entry, strict=False))
        except ValueError:
            networks.extend(_resolve(entry))
    return networks


def is_trusted_proxy(address: str | None) -> bool:
    ip = _valid_ip(address)
    if ip is None:
        return False
    parsed = ipaddress.ip_address(ip)
    return any(parsed in network for network in _trusted_networks())


def client_ip(request: HttpRequest) -> str | None:
    remote = _valid_ip(request.META.get("REMOTE_ADDR"))
    if is_trusted_proxy(remote):
        real = _valid_ip(request.META.get("HTTP_X_REAL_IP"))
        if real is not None:
            return real
    return remote


def request_id_for(request: HttpRequest) -> str:
    sent = request.headers.get(REQUEST_ID_HEADER, "")
    return sent if _REQUEST_ID_RE.match(sent) else uuid.uuid4().hex


class RequestContextMiddleware:
    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        request_id = request_id_for(request)
        ip = client_ip(request)
        request.request_id = request_id  # type: ignore[attr-defined]
        request.client_ip = ip  # type: ignore[attr-defined]
        id_token = _request_id.set(request_id)
        ip_token = _client_ip.set(ip)
        try:
            response = self.get_response(request)
        finally:
            _request_id.reset(id_token)
            _client_ip.reset(ip_token)
        response[REQUEST_ID_HEADER] = request_id
        return response


def clear_resolution_cache() -> None:
    """For tests: forget cached host-name resolutions."""
    _resolved.clear()


__all__: list[Any] = [
    "RequestContextMiddleware",
    "clear_resolution_cache",
    "client_ip",
    "current_client_ip",
    "current_request_id",
    "is_trusted_proxy",
]
