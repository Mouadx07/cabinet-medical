"""Mask the patient's own identifiers in the doctor's notes before they leave Django (IA-05).

Django already sends only `notes`, `age` and `sex`; but the notes are free text and the
doctor may have typed the patient's name, CIN, phone or e-mail in them. Each one found is
replaced by a placeholder:

    first / last name → « [patient] »   CIN → « [CIN] »
    phone             → « [téléphone] » e-mail → « [e-mail] »

Matching ignores case and accents (« Bénani » matches « BENANI »). Phones match with any
spacing or separator, with a `0`, `+212`, `00212` or `212` prefix (also in parentheses) or
none. Names match as whole words: the full name in either order, the full first or last name
(the parts of a compound name joined by a space, a hyphen, an apostrophe or nothing), and
each part of a compound name of at least 3 letters. The masked text is only what is sent:
nothing is stored.
"""

import re
import unicodedata
from collections.abc import Iterable
from typing import Any, Final

PATIENT: Final = "[patient]"
CIN: Final = "[CIN]"
PHONE: Final = "[téléphone]"
EMAIL: Final = "[e-mail]"

NAME_PART_MIN_LENGTH: Final = 3
PHONE_NSN_LENGTH: Final = 9  # Moroccan national number without the 0 / +212 prefix

_SEP = r"[\s.\-/]*"  # what people type between phone digits
# Straight, typographic (U+2019) and modifier-letter (U+02BC) apostrophes.
_APOSTROPHES = "'\u2019\u02bc"
_NAME_SEP = rf"[\s\-{_APOSTROPHES}]+"  # between first and last name
_PART_SEP = rf"[\s\-{_APOSTROPHES}]*"  # inside a compound name: « Ben Saïd », « Bensaid »
_NAME_SPLIT = re.compile(rf"[\s\-{_APOSTROPHES}]+")


def _fold(char: str) -> str:
    """Lower case without accents; may be 0 chars (a combining mark) or several (ß → ss)."""
    decomposed = unicodedata.normalize("NFD", char)
    return "".join(c for c in decomposed if not unicodedata.combining(c)).casefold()


def _folded(text: str) -> tuple[str, list[int]]:
    """The folded text and, for each folded char, the index of its original char."""
    chars: list[str] = []
    origin: list[int] = []
    for index, char in enumerate(text):
        for folded in _fold(char):
            chars.append(folded)
            origin.append(index)
    return "".join(chars), origin


def fold(text: str) -> str:
    return _folded(text)[0]


def _replace(text: str, pattern: re.Pattern[str], placeholder: str) -> str:
    """Replace every match of `pattern` (written for the folded text) in the original text."""
    folded, origin = _folded(text)
    spans = [(origin[m.start()], origin[m.end() - 1] + 1) for m in pattern.finditer(folded)]
    for start, end in reversed(spans):
        text = text[:start] + placeholder + text[end:]
    return text


def _word(alternatives: Iterable[str]) -> re.Pattern[str] | None:
    unique = sorted(set(alternatives), key=len, reverse=True)  # longest first
    if not unique:
        return None
    return re.compile(r"(?<!\w)(?:" + "|".join(unique) + r")(?!\w)")


def _name_regex(name: str) -> str:
    return _PART_SEP.join(re.escape(part) for part in _NAME_SPLIT.split(name) if part)


def _name_pattern(first_name: str, last_name: str) -> re.Pattern[str] | None:
    names = [fold(n).strip() for n in (first_name, last_name) if n and n.strip()]
    alternatives = [_name_regex(n) for n in names]
    if len(names) == 2:
        first, last = names
        alternatives += [
            _name_regex(first) + _NAME_SEP + _name_regex(last),
            _name_regex(last) + _NAME_SEP + _name_regex(first),
        ]
    for name in names:
        alternatives += [
            re.escape(part) for part in _NAME_SPLIT.split(name) if len(part) >= NAME_PART_MIN_LENGTH
        ]
    return _word(alternatives)


def _cin_pattern(cin: str | None) -> re.Pattern[str] | None:
    value = fold(cin or "").replace(" ", "")
    match = re.fullmatch(r"([a-z]{1,2})(\d{1,6})", value)
    if not match:
        return None
    letters, digits = match.groups()
    return re.compile(rf"(?<![a-z0-9]){re.escape(letters)}{_SEP}{digits}(?!\d)")


def _phone_pattern(phone: str) -> re.Pattern[str] | None:
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) < PHONE_NSN_LENGTH:
        return None
    nsn = digits[-PHONE_NSN_LENGTH:]
    # Optional prefix: 0, +212, 00212 or 212, possibly in parentheses, « (0) » after it; the
    # bare 9-digit national number is masked too.
    # Never two separator runs side by side (they would backtrack quadratically).
    intl = rf"\(?(?:(?:\+|00){_SEP})?212(?:{_SEP}\))?{_SEP}(?:\(0\){_SEP})?"
    prefix = rf"(?:{intl}|0{_SEP})?"
    body = _SEP.join(nsn)
    return re.compile(rf"(?<![\d+]){prefix}{body}(?!\d)")


def _email_pattern(email: str) -> re.Pattern[str] | None:
    value = fold(email or "").strip()
    if not value:
        return None
    return re.compile(rf"(?<![\w.+-]){re.escape(value)}(?![\w-])")


def mask_patient_identifiers(notes: str, patient: Any) -> str:
    """Return `notes` with the patient's own identifiers replaced by placeholders.

    E-mail first (it often contains the names), then phone, CIN and names.
    """
    steps = (
        (_email_pattern(patient.email), EMAIL),
        (_phone_pattern(patient.phone), PHONE),
        (_cin_pattern(patient.cin), CIN),
        (_name_pattern(patient.first_name, patient.last_name), PATIENT),
    )
    for pattern, placeholder in steps:
        if pattern is not None:
            notes = _replace(notes, pattern, placeholder)
    return notes
