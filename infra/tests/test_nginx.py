"""Static checks of the nginx configuration and TLS bootstrap (T-05, T-48): ENF-02, ENF-03, ENF-29,
D-27, D-28."""

import json
import re
from typing import Any

from conftest import NGINX, ROOT, read

SECURITY_INCLUDE = "include /etc/nginx/snippets/security-headers.conf;"


def test_enf02_http_redirects_to_https() -> None:
    http = read(NGINX / "snippets" / "http.conf")
    assert "listen 80" in http
    assert "return 301 https://$host$request_uri;" in http


def test_enf02_https_server_with_tls_and_hsts() -> None:
    for conf in ("default.conf", "dev.conf"):
        text = read(NGINX / conf)
        assert "listen 443 ssl" in text, conf
        assert "include /etc/nginx/snippets/tls.conf;" in text, conf
    tls = read(NGINX / "snippets" / "tls.conf")
    assert SECURITY_INCLUDE in tls
    headers = read(NGINX / "snippets" / "security-headers.conf")
    assert 'Strict-Transport-Security "max-age=31536000" always' in headers
    assert "TLSv1.2 TLSv1.3" in tls


def test_enf02_every_location_with_add_header_repeats_hsts() -> None:
    # nginx drops server-level add_header in a location that declares its own.
    for path in (NGINX / "default.conf", NGINX / "snippets" / "api.conf"):
        for block in re.findall(r"location[^{]*\{[^}]*\}", read(path)):
            if "add_header" in block:
                # Directly, or through the snippet that carries HSTS (asserted above).
                assert "Strict-Transport-Security" in block or SECURITY_INCLUDE in block, (
                    path.name,
                    block,
                )


def test_enf02_api_proxy_sends_real_ip_and_forwarded_proto() -> None:
    api = read(NGINX / "snippets" / "api.conf")
    assert "location ^~ /api {" in api
    assert "proxy_pass http://backend:8000;" in api
    assert "proxy_set_header X-Real-IP         $remote_addr;" in api
    assert "proxy_set_header X-Forwarded-Proto https;" in api
    for conf in ("default.conf", "dev.conf"):
        assert "include /etc/nginx/snippets/api.conf;" in read(NGINX / conf), conf


def test_cahier10_production_serves_angular_with_spa_fallback() -> None:
    text = read(NGINX / "default.conf")
    assert "root /usr/share/nginx/html;" in text
    assert "try_files $uri $uri/ /index.html;" in text
    dockerfile = read(ROOT / "frontend" / "Dockerfile")
    assert "COPY --from=build /app/dist/medicab/browser /usr/share/nginx/html" in dockerfile


def test_d27_tls_script_prefers_mkcert_else_generates_self_signed() -> None:
    script = read(NGINX / "10-medicab-tls.sh")
    mkcert = script.index('"$MKCERT_DIR/cert.pem"')
    self_signed = script.index("openssl req -x509")
    assert mkcert < self_signed
    assert "subjectAltName=DNS:localhost" in script
    dockerfile = read(ROOT / "frontend" / "Dockerfile")
    assert "apk add --no-cache openssl" in dockerfile
    assert "/docker-entrypoint.d/10-medicab-tls.sh" in dockerfile


def test_d28_server_version_hidden() -> None:
    for conf in ("default.conf", "dev.conf"):
        assert "server_tokens off;" in read(NGINX / conf), conf


def test_ca12_http2_connection_is_not_recycled_after_1000_requests() -> None:
    # nginx's default (1000) closes the browser's only connection in the middle of a page load.
    for conf in ("default.conf", "dev.conf"):
        value = re.search(r"^keepalive_requests (\d+);", read(NGINX / conf), re.MULTILINE)
        assert value is not None, conf
        assert int(value.group(1)) >= 100_000, conf


def test_enf29_api_prefix_wins_over_static_file_regex() -> None:
    # A regex location (e.g. `\.js$`) beats a plain prefix: `^~` keeps every /api URL on the API.
    api = read(NGINX / "snippets" / "api.conf")
    assert "location ^~ /api {" in api
    assert "location /api {" not in api


def test_enf29_api_static_files_served_by_nginx_from_shared_volume(
    services: dict[str, Any],
) -> None:
    api = read(NGINX / "snippets" / "api.conf")
    assert "location ^~ /api/static/ {" in api
    assert "alias /usr/share/nginx/api-static/;" in api
    assert "api-static:/usr/share/nginx/api-static:ro" in services["nginx"]["volumes"]
    assert "api-static:/app/staticfiles" in services["backend"]["volumes"]
    entrypoint = read(ROOT / "backend" / "docker-entrypoint.sh")
    assert "collectstatic --noinput" in entrypoint


# --- ENF-03: security headers and Content-Security-Policy (T-48) --------------------------------


def _csp_map() -> dict[str, dict[str, list[str]]]:
    """The `map $uri $medicab_csp` entries, in file order: key -> {directive: [sources]}."""
    text = read(NGINX / "snippets" / "csp-map.conf")
    body = text[text.index("map $uri $medicab_csp {") :]
    entries = re.findall(r'^\s*(\S+)\s+"([^"]+)";', body, flags=re.M)
    policies: dict[str, dict[str, list[str]]] = {}
    for key, value in entries:
        directives = [d.split() for d in value.split(";") if d.strip()]
        policies[key] = {d[0]: d[1:] for d in directives}
    return policies


def test_enf03_security_headers_snippet_sends_every_header_always() -> None:
    headers = read(NGINX / "snippets" / "security-headers.conf")
    for line in (
        'add_header Strict-Transport-Security "max-age=31536000" always;',
        'add_header X-Content-Type-Options "nosniff" always;',
        'add_header X-Frame-Options "DENY" always;',
        'add_header Referrer-Policy "same-origin" always;',
        "add_header Content-Security-Policy $medicab_csp always;",
    ):
        assert line in headers, line
    assert re.search(r'add_header Permissions-Policy "[^"]*camera=\(\)[^"]*" always;', headers)


def test_enf03_every_location_with_add_header_includes_the_security_headers() -> None:
    for path in (NGINX / "default.conf", NGINX / "snippets" / "api.conf"):
        blocks = re.findall(r"location[^{]*\{[^}]*\}", read(path))
        assert blocks, path.name
        for block in blocks:
            if "add_header" in block:
                assert SECURITY_INCLUDE in block, (path.name, block)


def test_enf03_api_proxy_hides_the_django_copies_of_nginx_headers() -> None:
    api = read(NGINX / "snippets" / "api.conf")
    block = api[api.index("location ^~ /api {") :]
    for header in ("X-Frame-Options", "X-Content-Type-Options", "Referrer-Policy"):
        assert f"proxy_hide_header {header};" in block, header


def test_enf03_csp_map_included_in_both_configs_before_the_servers() -> None:
    for conf in ("default.conf", "dev.conf"):
        text = read(NGINX / conf)
        include = "include /etc/nginx/snippets/csp-map.conf;"
        assert include in text, conf
        assert text.index(include) < text.index("server {"), conf


def test_enf03_app_csp_is_strict() -> None:
    app = _csp_map()["default"]
    assert app["default-src"] == ["'self'"]
    assert app["script-src"] == ["'self'"]  # no inline script, no eval, no external origin
    assert app["object-src"] == ["'none'"]
    assert app["frame-ancestors"] == ["'none'"]
    assert app["base-uri"] == ["'self'"]
    assert app["form-action"] == ["'self'"]
    assert app["connect-src"] == ["'self'"]
    # data: only for the icon font FullCalendar embeds in its CSS.
    assert app["font-src"] == ["'self'", "data:"]
    assert "upgrade-insecure-requests" in app
    for directive, sources in app.items():
        assert "'unsafe-eval'" not in sources, directive
        assert not any(s.startswith(("http:", "https:", "*")) for s in sources), directive
        if directive != "style-src":  # documented compromise (docs/reports/asvs-l1.md)
            assert "'unsafe-inline'" not in sources, directive


def test_enf03_api_csp_denies_everything_and_docs_keep_the_app_csp() -> None:
    policies = _csp_map()
    keys = list(policies)
    # Regexes are tried in order: /api/docs must win over /api.
    assert keys.index("~^/api/docs") < keys.index("~^/api")
    assert policies["~^/api/docs"] == policies["default"]
    api = policies["~^/api"]
    assert api["default-src"] == ["'none'"]
    assert api["frame-ancestors"] == ["'none'"]


def test_enf03_production_build_has_no_inline_event_handler() -> None:
    """Critical-CSS inlining adds `<link onload="...">`, an inline handler a strict CSP blocks."""
    angular = json.loads(read(ROOT / "frontend" / "angular.json"))
    production = angular["projects"]["medicab"]["architect"]["build"]["configurations"][
        "production"
    ]
    assert production["optimization"]["styles"]["inlineCritical"] is False
    index = read(ROOT / "frontend" / "src" / "index.html")
    assert "<script" not in index
    assert not re.search(r"\son[a-z]+=", index)
