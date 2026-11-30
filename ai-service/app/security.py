"""Service-to-service authentication: only Django may call `/v1/*` (IA-01).

Django sends the shared secret in `X-Service-Token`. The comparison is constant-time and
the token is never logged.
"""

import hmac
from typing import Annotated

from fastapi import Header, Request

from app.config import Settings
from app.errors import ServiceError

SERVICE_TOKEN_HEADER = "X-Service-Token"  # noqa: S105 - header name, not a secret


async def require_service_token(
    request: Request,
    x_service_token: Annotated[str | None, Header(alias=SERVICE_TOKEN_HEADER)] = None,
) -> None:
    settings: Settings = request.app.state.settings
    expected = settings.ai_service_token.get_secret_value().encode()
    given = (x_service_token or "").encode()
    if not given or not hmac.compare_digest(given, expected):
        raise ServiceError(401, "invalid_service_token")
