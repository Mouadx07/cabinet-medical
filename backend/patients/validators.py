"""Patient field rules (RG-06)."""

from datetime import date

from django.core.exceptions import ValidationError
from django.utils import timezone

MAX_AGE_YEARS = 120

BIRTH_DATE_FUTURE = "La date de naissance ne peut pas être dans le futur."
BIRTH_DATE_TOO_OLD = "La date de naissance ne peut pas être antérieure à 120 ans."


def today() -> date:
    """Today in the clinic's time zone (Africa/Casablanca), not in UTC."""
    return timezone.localdate()


def oldest_birth_date(reference: date) -> date:
    """`reference` minus 120 years (29 February falls back to 28 February)."""
    try:
        return reference.replace(year=reference.year - MAX_AGE_YEARS)
    except ValueError:
        return reference.replace(year=reference.year - MAX_AGE_YEARS, day=28)


def validate_birth_date(value: date) -> None:
    """RG-06: neither in the future nor more than 120 years ago."""
    reference = today()
    if value > reference:
        raise ValidationError(BIRTH_DATE_FUTURE, code="birth_date_future")
    if value < oldest_birth_date(reference):
        raise ValidationError(BIRTH_DATE_TOO_OLD, code="birth_date_too_old")


def age_on(birth_date: date, reference: date) -> int:
    """Age in full years on `reference` (EF-18)."""
    before_birthday = (reference.month, reference.day) < (birth_date.month, birth_date.day)
    return reference.year - birth_date.year - int(before_birthday)
