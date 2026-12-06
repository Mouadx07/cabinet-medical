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
    # D-61: one generation at a time on the local model (SOAP draft or record summary).
    "ai_busy": (
        "L’assistant traite déjà une autre demande. Vos notes sont conservées, "
        "réessayez dans un instant."
    ),
    # Dictation (T-51, IA-10): same wording as the ai-service; the audio is never stored.
    "audio_empty": "L’enregistrement est vide. Dictez à nouveau.",
    "audio_invalid": "L’enregistrement audio est illisible. Dictez à nouveau.",
    "audio_too_long": "La dictée dépasse 60 secondes. Dictez en plusieurs fois.",
    "audio_too_large": "L’enregistrement audio est trop volumineux. Dictez en plusieurs fois.",
}

AI_STATUS: Final = {
    "ai_unavailable": status.HTTP_503_SERVICE_UNAVAILABLE,
    "ai_timeout": status.HTTP_504_GATEWAY_TIMEOUT,
    "ai_invalid_output": status.HTTP_502_BAD_GATEWAY,
    "ai_busy": status.HTTP_503_SERVICE_UNAVAILABLE,
    "audio_empty": status.HTTP_400_BAD_REQUEST,
    "audio_invalid": status.HTTP_400_BAD_REQUEST,
    "audio_too_long": status.HTTP_400_BAD_REQUEST,
    "audio_too_large": status.HTTP_400_BAD_REQUEST,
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
    """No usable answer: 502, 503 or 504 with an `ai_*` code, or 400 with an `audio_*` code."""

    def __init__(self, code: str) -> None:
        super().__init__(code, AI_MESSAGES[code])
        self.status_code = AI_STATUS[code]
