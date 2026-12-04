"""Controlled AI errors (IA-02, IA-04): same codes and messages as the ai-service (T-33).

The doctor's notes are never lost: the UI keeps them and shows the message as is.
"""

from typing import Final

from rest_framework import status

from common.errors import BusinessRuleError

AI_MESSAGES: Final = {
    "ai_unavailable": "Assistant indisponible, vos notes sont conservées.",
    "ai_timeout": "L’assistant n’a pas répondu à temps. Vos notes sont conservées, réessayez.",
    "ai_invalid_output": (
        "L’assistant a produit une réponse inexploitable. Vos notes sont conservées, réessayez."
    ),
}

AI_STATUS: Final = {
    "ai_unavailable": status.HTTP_503_SERVICE_UNAVAILABLE,
    "ai_timeout": status.HTTP_504_GATEWAY_TIMEOUT,
    "ai_invalid_output": status.HTTP_502_BAD_GATEWAY,
}

PATIENT_SEX_UNSUPPORTED: Final = (
    "Le sexe enregistré pour ce patient n’est pas pris en charge par l’assistant. "
    "Corrigez la fiche du patient puis réessayez."
)

MASKED_NOTES_TOO_LONG: Final = (
    "Une fois les identifiants du patient masqués, vos notes dépassent 10 000 caractères. "
    "Raccourcissez-les puis réessayez."
)


class AIGatewayError(BusinessRuleError):
    """The AI service gave no usable answer: 502, 503 or 504 with an `ai_*` code."""

    def __init__(self, code: str) -> None:
        super().__init__(code, AI_MESSAGES[code])
        self.status_code = AI_STATUS[code]
