"""IA-01: only Django (holder of the service token) can call `/v1/*`."""

from fastapi.routing import APIRoute

from app.main import v1
from app.security import require_service_token

EXPECTED_401 = {
    "code": "invalid_service_token",
    "message": "Jeton de service manquant ou invalide.",
    "fields": {},
}


def test_ia01_v1_missing_service_token_returns_401(client):
    response = client.get("/v1/ping")

    assert response.status_code == 401
    assert response.json() == EXPECTED_401


def test_ia01_v1_invalid_service_token_returns_401(client, auth):
    for bad in ("wrong", auth["X-Service-Token"] + "x", auth["X-Service-Token"][:-1], " "):
        response = client.get("/v1/ping", headers={"X-Service-Token": bad})

        assert response.status_code == 401, bad
        assert response.json() == EXPECTED_401


def test_ia01_v1_valid_service_token_returns_200(client, auth):
    response = client.get("/v1/ping", headers=auth)

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_ia01_every_v1_route_requires_service_token(app, client):
    # The token is a router-level dependency, so it covers every route added to `v1`.
    assert require_service_token in {dep.dependency for dep in v1.dependencies}
    # No /v1 route may be declared outside the protected router.
    direct = [r for r in app.routes if isinstance(r, APIRoute) and r.path.startswith("/v1")]
    assert direct == []
    v1_routes = [r for r in v1.routes if isinstance(r, APIRoute)]
    assert v1_routes, "expected at least one /v1 route"
    for route in v1_routes:
        assert route.path.startswith("/v1/")
        for method in route.methods or set():
            response = client.request(method, route.path)
            assert response.status_code == 401, (method, route.path)


def test_ia01_health_does_not_require_token(client, ollama_mock):
    ollama_mock.get("/api/tags").respond(200, json={"models": []})
    ollama_mock.get("/api/ps").respond(200, json={"models": []})

    assert client.get("/health").status_code == 200
