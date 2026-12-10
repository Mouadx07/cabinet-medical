"""ENF-10 and the coding conventions §5: every error uses {code, message, fields}, never a trace."""

import uuid

import pytest
from rest_framework.test import APIClient

GADGETS_URL = "/api/_test/gadgets"


@pytest.mark.django_db
def test_enf10_validation_error_uses_standard_format(auth_client):
    response = auth_client.post(GADGETS_URL, {"color": "rouge"}, format="json")

    assert response.status_code == 400
    assert response.json() == {
        "code": "validation_error",
        "message": "Certains champs sont invalides. Corrigez-les puis réessayez.",
        "fields": {"name": ["Ce champ est obligatoire."]},
    }


@pytest.mark.django_db
def test_enf10_malformed_json_returns_parse_error(auth_client):
    response = auth_client.post(GADGETS_URL, "{not json", content_type="application/json")

    assert response.status_code == 400
    body = response.json()
    assert body["code"] == "parse_error"
    assert body["fields"] == {}


@pytest.mark.django_db
def test_enf10_not_found_uses_standard_format(auth_client):
    response = auth_client.get(f"{GADGETS_URL}/{uuid.uuid4()}")

    assert response.status_code == 404
    assert response.json() == {
        "code": "not_found",
        "message": "L’élément demandé est introuvable.",
        "fields": {},
    }


def test_enf10_unknown_url_returns_json_404(client):
    response = client.get("/api/route-inexistante")

    assert response.status_code == 404
    assert response["Content-Type"] == "application/json"
    assert response.json()["code"] == "not_found"


@pytest.mark.django_db
def test_enf10_unauthenticated_returns_401_standard_format(api_client):
    response = api_client.get(GADGETS_URL)

    assert response.status_code == 401
    assert response.json() == {
        "code": "not_authenticated",
        "message": "Vous devez être connecté pour effectuer cette action.",
        "fields": {},
    }
    assert response["WWW-Authenticate"].startswith("Bearer")


SESSION_INVALID = "Votre session n’est plus valide. Reconnectez-vous."


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("header", "code"),
    [
        ("Bearer abc.def.ghi", "token_not_valid"),
        ("Bearer ", "authentication_failed"),
    ],
)
def test_enf10_invalid_token_returns_401_french_message_not_library_repr(api_client, header, code):
    """T-59 B-01: SimpleJWT raises with a dict detail; its Python repr (English,
    `ErrorDetail(...)`) was echoed as the user message."""
    response = api_client.get(GADGETS_URL, HTTP_AUTHORIZATION=header)

    assert response.status_code == 401
    assert response.json() == {"code": code, "message": SESSION_INVALID, "fields": {}}


@pytest.mark.django_db
def test_enf10_deactivated_account_token_returns_401_french_message(api_client, user):
    """T-59 B-01: a token of an account deactivated during the session (§13.3 Session)."""
    from rest_framework_simplejwt.tokens import AccessToken

    token = AccessToken.for_user(user)
    user.is_active = False
    user.save(update_fields=["is_active"])

    response = api_client.get(GADGETS_URL, HTTP_AUTHORIZATION=f"Bearer {token}")

    assert response.status_code == 401
    body = response.json()
    assert body["message"] == SESSION_INVALID
    assert "ErrorDetail" not in response.content.decode()


@pytest.mark.django_db
def test_enf10_method_not_allowed_uses_standard_format(auth_client):
    response = auth_client.delete(f"{GADGETS_URL}/{uuid.uuid4()}")

    assert response.status_code == 405
    assert response.json()["code"] == "method_not_allowed"


@pytest.mark.django_db
def test_enf10_unhandled_exception_returns_generic_500_without_traceback(user):
    client = APIClient(raise_request_exception=False)
    client.force_authenticate(user)

    response = client.get("/api/_test/crash")

    assert response.status_code == 500
    assert response.json() == {
        "code": "server_error",
        "message": "Une erreur inattendue est survenue. Réessayez plus tard.",
        "fields": {},
    }
    assert b"secret internal detail" not in response.content
    assert b"Traceback" not in response.content


@pytest.mark.django_db
def test_enf10_oversized_body_returns_413_standard_format(auth_client, settings):
    """T-50 A-01: a body over DATA_UPLOAD_MAX_MEMORY_SIZE was an unhandled 500."""
    settings.DATA_UPLOAD_MAX_MEMORY_SIZE = 1024
    response = auth_client.post(GADGETS_URL, {"name": "x" * 2048}, format="json")

    assert response.status_code == 413
    assert response.json() == {
        "code": "payload_too_large",
        "message": "Les données envoyées sont trop volumineuses.",
        "fields": {},
    }
