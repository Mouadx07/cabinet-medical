"""Static checks of the nginx configuration and TLS bootstrap (T-05): ENF-02, ENF-29, D-27, D-28."""

import re
from typing import Any

from conftest import NGINX, ROOT, read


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
    assert 'Strict-Transport-Security "max-age=31536000" always' in tls
    assert "TLSv1.2 TLSv1.3" in tls


def test_enf02_every_location_with_add_header_repeats_hsts() -> None:
    # nginx drops server-level add_header in a location that declares its own.
    for path in (NGINX / "default.conf", NGINX / "snippets" / "api.conf"):
        for block in re.findall(r"location[^{]*\{[^}]*\}", read(path)):
            if "add_header" in block:
                assert "Strict-Transport-Security" in block, (path.name, block)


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
