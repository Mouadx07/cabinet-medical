"""T-11: request id and client IP of each request (ENF-23, D-22)."""

import re
import socket

import pytest
from django.test import RequestFactory, override_settings

from common import request_context
from common.request_context import client_ip, current_client_ip, current_request_id


@pytest.fixture(autouse=True)
def _fresh_resolution_cache():
    request_context.clear_resolution_cache()
    yield
    request_context.clear_resolution_cache()


def _request(remote: str, real: str | None = None):
    if real is None:
        return RequestFactory().get("/", REMOTE_ADDR=remote)
    return RequestFactory().get("/", REMOTE_ADDR=remote, HTTP_X_REAL_IP=real)


@pytest.mark.django_db
def test_enf23_request_id_echoed(api_client):
    response = api_client.get("/api/health", HTTP_X_REQUEST_ID="0f1e2d3c-4b5a-6978")

    assert response["X-Request-ID"] == "0f1e2d3c-4b5a-6978"


@pytest.mark.django_db
@pytest.mark.parametrize("sent", [None, "court", "a" * 65, "id avec espaces", "<script>x</script>"])
def test_enf23_invalid_request_id_is_replaced(api_client, sent):
    headers = {} if sent is None else {"HTTP_X_REQUEST_ID": sent}

    response = api_client.get("/api/health", **headers)

    assert re.fullmatch(r"[0-9a-f]{32}", response["X-Request-ID"])


def test_enf23_context_is_empty_outside_a_request():
    assert current_request_id() == ""
    assert current_client_ip() is None


@override_settings(TRUSTED_PROXIES=["10.0.0.0/8"])
def test_d22_x_real_ip_trusted_only_from_proxy():
    assert client_ip(_request("10.1.2.3", "203.0.113.9")) == "203.0.113.9"
    # Trusted peer without (or with a garbage) header: the peer itself.
    assert client_ip(_request("10.1.2.3")) == "10.1.2.3"
    assert client_ip(_request("10.1.2.3", "pas-une-ip")) == "10.1.2.3"


@override_settings(TRUSTED_PROXIES=["10.0.0.0/8"])
def test_d22_spoofed_x_real_ip_from_untrusted_address_ignored():
    assert client_ip(_request("192.168.1.50", "203.0.113.9")) == "192.168.1.50"
    assert client_ip(_request("pas-une-ip", "203.0.113.9")) is None


@override_settings(TRUSTED_PROXIES=["nginx"])
def test_d22_hostname_proxy_entry_resolved(monkeypatch):
    calls = []

    def fake_getaddrinfo(host, port):
        calls.append(host)
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("172.20.0.5", 0))]

    monkeypatch.setattr(request_context.socket, "getaddrinfo", fake_getaddrinfo)

    assert client_ip(_request("172.20.0.5", "203.0.113.9")) == "203.0.113.9"
    assert client_ip(_request("172.20.0.6", "203.0.113.9")) == "172.20.0.6"
    assert calls == ["nginx"]  # cached


@override_settings(TRUSTED_PROXIES=["nginx"])
def test_d22_unresolvable_proxy_host_trusts_nothing(monkeypatch):
    def failing_getaddrinfo(host, port):
        raise socket.gaierror("unknown host")

    monkeypatch.setattr(request_context.socket, "getaddrinfo", failing_getaddrinfo)

    assert client_ip(_request("172.20.0.5", "203.0.113.9")) == "172.20.0.5"


def test_d22_default_trusts_only_the_nginx_service():
    from django.conf import settings

    assert settings.TRUSTED_PROXIES == ["nginx"]
