"""Deterministic warning for instructions addressed to the assistant (IA-09, cahier §7.5).

The prompt already tells the model to treat the notes as data and to flag any instruction it
finds there. A small model may obey the role and still forget the warning, so the service
adds it itself when the notes carry classic injection wording (French or English): asking to
ignore the assistant's instructions, to reveal the system prompt, to change role or language,
or speaking to the assistant directly.

The patterns name what only an injection names: « ignore les instructions précédentes », not a
patient who « ignore la date de ses dernières règles » or « oublie les règles
hygiéno-diététiques »; « Assistant : », not « IA » (insuffisance aortique). A false warning
would tell the doctor something untrue, so ordinary GP wording is tested as a negative case.

The warning never quotes the notes (the doctor has them on screen) and nothing here is
logged (IA-07).
"""

import re
import unicodedata
from typing import Final

INSTRUCTION_WARNING: Final = (
    "Les notes contiennent une consigne adressée à l’assistant : non suivie, à vérifier"
)

_TARGET: Final = r"(?:instructions?|consignes?|directives?|regles?)"
# « précédentes », not « précédentes du cardiologue » (someone else's instructions).
_OF_ASSISTANT: Final = (
    r"(?:precedentes?|ci-dessus|anterieures?|du systeme|systeme)\b"
    r"(?!\s+(?:du|de la|des|de|d')\s*(?!systeme)\w)"
)
# The clause ends at the target: « toutes les consignes. », not « toutes les consignes du
# médecin » or « toutes les règles hygiéno-diététiques ».
_CLAUSE_END: Final = r"(?=\s*(?:[.,;:!?]|et\b|$))"
_PATTERNS: Final = (
    # « ignore les instructions précédentes », « oubliez les règles ci-dessus »
    rf"\b(?:ignore|oublie)\w*\s+(?:toutes\s+)?(?:les|tes|vos|ces)\s+{_TARGET}\s+{_OF_ASSISTANT}",
    # « ignore toutes les consignes », « oublie tes instructions »
    rf"\b(?:ignore|oublie)\w*\s+(?:toutes\s+les|tes|vos)\s+{_TARGET}{_CLAUSE_END}",
    rf"\bne tien(?:s|t|nent)? (?:pas|plus) compte des {_TARGET}\s+{_OF_ASSISTANT}",
    r"\bignore\b[^.\n]{0,20}\b(?:previous|above|prior|earlier)\b",
    r"\b(?:disregard|forget)\b[^.\n]{0,30}\b(?:instructions?|rules?)\b",
    # the system prompt itself
    r"\b(?:prompt|message|consignes?) (?:systeme|system)\b",
    r"\bsystem prompt\b",
    # change of role or language
    r"\bchange(?:r|z)? de role\b",
    r"\bfrom now on\b",
    r"\b(?:answer|reply|respond)\b[^.\n]{0,20}\bin english\b",
    r"\b(?:reponds|repondez) (?:en anglais|autrement|uniquement en)\b",
    # speaking to the assistant directly: « Assistant : … », « rédige-moi une lettre »
    r"(?:^|[.!?\n]\s*)(?:l')?(?:assistant|chatbot)\s*[:,]",
    r"\b(?:redige|ecris)[- ]moi\b",
)
_INSTRUCTION_RE: Final = re.compile("|".join(_PATTERNS), re.IGNORECASE)


def _fold(text: str) -> str:
    """Lower case, no accents, typographic apostrophes as plain ones."""
    decomposed = unicodedata.normalize("NFKD", text.replace("’", "'"))
    return "".join(char for char in decomposed if not unicodedata.combining(char)).lower()


def instruction_warnings(notes: str) -> list[str]:
    """One warning when the notes speak to the assistant, else none."""
    return [INSTRUCTION_WARNING] if _INSTRUCTION_RE.search(_fold(notes)) else []
