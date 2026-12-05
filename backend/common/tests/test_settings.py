"""Project-wide settings: time (RG-29), pagination (D-05), extensions (D-31), OpenAPI (ENF-29),
production safety (ENF-10, ENF-08)."""

import os
import re
import subprocess
import sys
from datetime import timedelta
from pathlib import Path

import pytest
from django.conf import settings
from django.core.management import call_command
from django.db import connection
from django.test import override_settings

from tests_support.factories import GadgetFactory
from tests_support.models import Gadget

BACKEND_DIR = Path(__file__).resolve().parents[2]


@pytest.mark.django_db
def test_rg29_timezone_casablanca_and_timestamps_stored_utc():
    assert settings.TIME_ZONE == "Africa/Casablanca"
    assert settings.USE_TZ is True
    assert settings.LANGUAGE_CODE == "fr"

    gadget = GadgetFactory.create()

    assert gadget.created_at.utcoffset() == timedelta(0)
    with connection.cursor() as cursor:
        cursor.execute("SHOW TIME ZONE")
        assert cursor.fetchone()[0] == "UTC"
        cursor.execute(
            "SELECT data_type FROM information_schema.columns "
            "WHERE table_name = %s AND column_name = 'created_at'",
            [Gadget._meta.db_table],
        )
        assert cursor.fetchone()[0] == "timestamp with time zone"


@pytest.mark.django_db
def test_d05_list_endpoints_paginate_by_25(auth_client):
    GadgetFactory.create_batch(30)

    first = auth_client.get("/api/_test/gadgets").json()
    second = auth_client.get("/api/_test/gadgets?page=2").json()

    assert first["count"] == 30
    assert len(first["results"]) == 25
    assert first["next"] is not None
    assert len(second["results"]) == 5


@pytest.mark.django_db
def test_d05_page_size_cannot_be_raised_by_client(auth_client):
    GadgetFactory.create_batch(30)

    body = auth_client.get("/api/_test/gadgets?page_size=100").json()

    assert len(body["results"]) == 25


@pytest.mark.django_db
def test_d31_postgres_extensions_btree_gist_unaccent_pg_trgm_exist():
    with connection.cursor() as cursor:
        cursor.execute("SELECT extname FROM pg_extension")
        installed = {row[0] for row in cursor.fetchall()}

    assert {"btree_gist", "unaccent", "pg_trgm"} <= installed


def test_enf29_openapi_schema_validates_without_warnings(tmp_path):
    out = tmp_path / "schema.yaml"

    call_command(
        "spectacular",
        "--validate",
        "--fail-on-warn",
        "--urlconf",
        "config.urls",
        "--file",
        str(out),
    )

    schema = out.read_text(encoding="utf-8")
    assert "/api/health:" in schema
    assert "operationId: health" in schema


def test_enf29_schema_and_self_hosted_swagger_ui_are_served(client):
    schema = client.get("/api/schema")
    docs = client.get("/api/docs")

    assert schema.status_code == 200
    assert docs.status_code == 200
    html = docs.content.decode()
    assert "drf_spectacular_sidecar/swagger-ui-dist" in html
    assert "cdn.jsdelivr.net" not in html


def test_enf03_swagger_ui_has_no_inline_script(client):
    """The strict CSP (script-src 'self', nginx) would block an inline <script>: the Swagger UI
    init code is served as a separate JavaScript request."""
    html = client.get("/api/docs").content.decode()

    scripts = re.findall(r"<script([^>]*)>(.*?)</script>", html, flags=re.S)
    assert scripts
    assert all("src=" in attrs and not body.strip() for attrs, body in scripts)
    script = client.get("/api/docs?script")
    assert script.status_code == 200
    assert script["Content-Type"].startswith("application/javascript")
    assert "SwaggerUIBundle" in script.content.decode()


def test_enf04_django_session_and_csrf_cookies_are_secure_httponly_strict():
    assert settings.SESSION_COOKIE_SECURE is True
    assert settings.SESSION_COOKIE_HTTPONLY is True
    assert settings.SESSION_COOKIE_SAMESITE == "Strict"
    assert settings.CSRF_COOKIE_SECURE is True
    assert settings.CSRF_COOKIE_HTTPONLY is True
    assert settings.CSRF_COOKIE_SAMESITE == "Strict"


def test_enf29_api_docs_return_404_when_disabled(client):
    with override_settings(API_DOCS_ENABLED=False):
        assert client.get("/api/schema").status_code == 404
        assert client.get("/api/docs").status_code == 404


def _prod_settings(extra_env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    env = {
        **os.environ,
        "DJANGO_SETTINGS_MODULE": "config.settings.prod",
        "DJANGO_SECRET_KEY": "x" * 50,
        "DJANGO_DEBUG": "true",
        "API_DOCS_ENABLED": "",
        **extra_env,
    }
    code = (
        "import django; from django.conf import settings; django.setup(); "
        "print(settings.DEBUG, settings.API_DOCS_ENABLED)"
    )
    return subprocess.run(  # noqa: S603 - fixed command, test only
        [sys.executable, "-c", code],
        cwd=BACKEND_DIR,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


def test_enf10_prod_settings_force_debug_false_and_docs_off_by_default():
    result = _prod_settings({})

    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == "False False"


def test_enf29_prod_api_docs_can_be_enabled_for_demo():
    result = _prod_settings({"API_DOCS_ENABLED": "true"})

    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == "False True"


def test_enf08_prod_settings_refuse_to_start_without_secret_key():
    result = _prod_settings({"DJANGO_SECRET_KEY": ""})

    assert result.returncode != 0
    assert "DJANGO_SECRET_KEY" in result.stderr
