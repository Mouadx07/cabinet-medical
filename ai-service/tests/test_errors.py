"""ENF-10: every error uses {code, message, fields}, no technical trace. ENF-23: request id."""

import uuid

import pytest
from fastapi.testclient import TestClient
from pydantic import BaseModel

from app.main import create_app


class Payload(BaseModel):
    age: int


@pytest.fixture
def test_client(settings):
    app = create_app(settings)

    @app.get("/boom")
    async def boom() -> None:
        raise RuntimeError("Traceback secret detail")

    @app.post("/echo")
    async def echo(payload: Payload) -> dict[str, int]:
        return {"age": payload.age}

    with TestClient(app, raise_server_exceptions=False) as client:
        yield client


def test_enf10_unknown_route_returns_404_error_format(client):
    response = client.get("/nope")

    assert response.status_code == 404
    assert response.json() == {
        "code": "not_found",
        "message": "L’élément demandé est introuvable.",
        "fields": {},
    }


def test_enf10_wrong_method_returns_405_error_format(client):
    response = client.post("/health")

    assert response.status_code == 405
    assert response.json()["code"] == "method_not_allowed"


def test_enf10_unhandled_exception_returns_generic_500_error_format(test_client):
    response = test_client.get("/boom")

    assert response.status_code == 500
    assert response.json() == {
        "code": "server_error",
        "message": "Une erreur inattendue est survenue. Réessayez plus tard.",
        "fields": {},
    }
    assert "secret" not in response.text.lower()


def test_enf10_validation_error_returns_422_error_format(test_client):
    response = test_client.post("/echo", json={"age": "abc"})

    assert response.status_code == 422
    assert response.json() == {
        "code": "validation_error",
        "message": "Certains champs sont invalides. Corrigez-les puis réessayez.",
        "fields": {"age": ["Valeur invalide."]},
    }
    assert "abc" not in response.text


def test_enf10_validation_error_on_missing_body(test_client):
    response = test_client.post("/echo")

    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"
    assert response.json()["fields"] == {"non_field_errors": ["Valeur invalide."]}


def test_enf23_request_id_header_echoed_or_regenerated_when_invalid(client):
    echoed = client.get("/v1/ping", headers={"X-Request-ID": "abc-123_x.y"})
    assert echoed.headers["X-Request-ID"] == "abc-123_x.y"

    for bad in ("a" * 65, "bad id", "x\ty", "<script>"):
        regenerated = client.get("/v1/ping", headers={"X-Request-ID": bad})
        assert regenerated.headers["X-Request-ID"] != bad
        uuid.UUID(regenerated.headers["X-Request-ID"])

    missing = client.get("/v1/ping")
    uuid.UUID(missing.headers["X-Request-ID"])
