"""ENF-29: the committed OpenAPI schema is the one the backend generates.

The Angular client is generated from `backend/openapi.yaml` (`make api-client`); if the
API changes without regenerating, this test (and `make api-client-check` in CI) fails.
"""

from pathlib import Path

from django.core.management import call_command

COMMITTED_SCHEMA = Path(__file__).resolve().parents[2] / "openapi.yaml"


def test_enf29_committed_openapi_schema_matches_backend(tmp_path):
    generated = tmp_path / "openapi.yaml"

    call_command(
        "spectacular",
        "--urlconf=config.urls",
        "--validate",
        "--fail-on-warn",
        f"--file={generated}",
    )

    assert COMMITTED_SCHEMA.read_text(encoding="utf-8") == generated.read_text(encoding="utf-8"), (
        "backend/openapi.yaml est périmé : lancez `make api-client` et committez le résultat."
    )


def test_enf29_schema_documents_health_operation():
    schema = COMMITTED_SCHEMA.read_text(encoding="utf-8")

    assert "operationId: health" in schema
    assert "/api/health:" in schema
