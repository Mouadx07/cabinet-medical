"""Shared field validators (RG-06)."""

from django.core.validators import RegexValidator

# RG-06: +212 or 0, then 5, 6 or 7, then 8 digits.
MOROCCAN_PHONE_REGEX = r"^(?:\+212|0)[5-7]\d{8}$"

validate_moroccan_phone = RegexValidator(
    regex=MOROCCAN_PHONE_REGEX,
    message="Le numéro doit commencer par +212 ou 0, puis 5, 6 ou 7, suivi de 8 chiffres.",
    code="invalid_phone",
)


def normalize_phone(value: str) -> str:
    """Drop the separators people type ("06 12-34.56 78") before validating and storing."""
    return "".join(ch for ch in value.strip() if ch not in " .-")


# RG-06: CIN = 1 or 2 letters followed by 1 to 6 digits.
CIN_REGEX = r"^[A-Z]{1,2}\d{1,6}$"

validate_cin = RegexValidator(
    regex=CIN_REGEX,
    message="La CIN doit comporter 1 ou 2 lettres suivies de 1 à 6 chiffres (ex. BE123456).",
    code="invalid_cin",
)


def normalize_cin(value: str) -> str:
    """Upper-case, without the spaces people type ("be 123456" → "BE123456")."""
    return "".join(value.split()).upper()
