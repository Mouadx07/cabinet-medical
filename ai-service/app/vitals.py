"""Checks on the vitals of an AI draft (§7.3, RG-15, IA-02).

The model only formats the doctor's notes; it must never invent a value (§7.3). After the
schema validation, every extracted vital goes through two checks:

1. Grounding: the value must be written in the notes. French decimal commas (« 38,2 ») and
   units next to the number (« 82 kg », « 38,2°C ») are accepted. A blood pressure written in
   cmHg (« 13/8 ») is read as 130/80 mmHg, and a warning says so.
2. RG-15 ranges (same bounds as `backend/consultations/models.py` VITAL_RANGES), systolic
   above diastolic.

A value that fails is set to null and a warning is added. The warning quotes the raw text of
the notes, so the doctor loses nothing (« TA 300/80 hors plage RG-15 : non reprise, à
vérifier »). A blood pressure given as two values is kept or dropped as a pair.
"""

import re
from dataclasses import dataclass
from decimal import Decimal
from typing import Final

Number = int | float
Vitals = dict[str, Number | None]

# RG-15, bounds included (cahier §5, RG-15).
RANGES: Final[dict[str, tuple[Decimal, Decimal]]] = {
    "ta_systolique": (Decimal(50), Decimal(260)),
    "ta_diastolique": (Decimal(30), Decimal(160)),
    "fc": (Decimal(20), Decimal(250)),
    "temperature": (Decimal(32), Decimal(43)),
    "poids": (Decimal("0.5"), Decimal(350)),
    "spo2": (Decimal(50), Decimal(100)),
}
LABELS: Final = {
    "ta_systolique": "TA systolique",
    "ta_diastolique": "TA diastolique",
    "fc": "FC",
    "temperature": "Température",
    "poids": "Poids",
    "spo2": "SpO2",
}
UNITS: Final = {
    "ta_systolique": "mmHg",
    "ta_diastolique": "mmHg",
    "fc": "bpm",
    "temperature": "°C",
    "poids": "kg",
    "spo2": "%",
}
SINGLE_VITALS: Final = ("fc", "temperature", "poids", "spo2")

# A blood pressure written with both numbers ≤ 30 is in cmHg (13/8 = 130/80 mmHg).
CMHG_MAX: Final = Decimal(30)
CMHG_FACTOR: Final = Decimal(10)

_UNIT = r"(?:\s?(?:°\s?C|°|kg|bpm|/\s?min|%|mmHg|cmHg))?"
# « 39°5 » is not 39 followed by a unit: the number must not run on after a degree sign.
_NUMBER_RE = re.compile(
    r"(?<![\d.,])(\d{1,3}(?:[.,]\d{1,2})?)(?!\d|[.,]\d|°\d)" + _UNIT, re.IGNORECASE
)
# French temperature notation « 37°5 » = 37.5 °C (no space, one digit after the degree sign).
_DEGREE_RE = re.compile(r"(?<![\d.,])(\d{2})°(\d)(?![\d.,])")
_PAIR_NUMBER = r"(\d{1,3}(?:[.,]\d)?)"
_PAIR_RE = re.compile(
    rf"(?<![\d.,]){_PAIR_NUMBER}\s?/\s?{_PAIR_NUMBER}(?!\d|[.,]\d)(?:\s?(?:mmHg|cmHg))?",
    re.IGNORECASE,
)

OUT_OF_RANGE = "{label} {raw} hors plage RG-15 : non reprise, à vérifier"
INCONSISTENT = "TA {raw} incohérente (systolique ≤ diastolique) : non reprise, à vérifier"
NOT_IN_NOTES = "{label} {value} {unit} absente de vos notes : non reprise"
CMHG_READ = "TA notée {raw}, interprétée {systolic}/{diastolic} mmHg"
PAIR_DROPPED = "{label} {value} mmHg non reprise : la TA se reprend en entier, à vérifier"


@dataclass(frozen=True)
class _Mention:
    raw: str
    value: Decimal


@dataclass(frozen=True)
class _Pair:
    raw: str
    first: Decimal
    second: Decimal


def _decimal(text: str) -> Decimal:
    return Decimal(text.replace(",", "."))


def _as_decimal(value: Number) -> Decimal:
    return Decimal(str(value))


def _format(value: Number | Decimal) -> str:
    """French number display: 38,2 ; 130."""
    number = value if isinstance(value, Decimal) else _as_decimal(value)
    return format(number.normalize(), "f").replace(".", ",")


def _in_range(key: str, value: Decimal) -> bool:
    low, high = RANGES[key]
    return low <= value <= high


def _number(value: Decimal) -> Number:
    return int(value) if value == value.to_integral_value() else float(value)


class _Notes:
    """The numbers and number pairs written in the doctor's notes."""

    def __init__(self, notes: str) -> None:
        self.numbers = [
            _Mention(match.group(0).strip(), _decimal(match.group(1)))
            for match in _NUMBER_RE.finditer(notes)
        ] + [
            _Mention(match.group(0), Decimal(f"{match.group(1)}.{match.group(2)}"))
            for match in _DEGREE_RE.finditer(notes)
        ]
        self.pairs = [
            _Pair(match.group(0).strip(), _decimal(match.group(1)), _decimal(match.group(2)))
            for match in _PAIR_RE.finditer(notes)
        ]

    def find(self, value: Decimal) -> _Mention | None:
        return next((m for m in self.numbers if m.value == value), None)


def check_vitals(vitals: Vitals, notes: str) -> tuple[Vitals, list[str]]:
    """Return the vitals that pass grounding and RG-15, and the warnings for the others."""
    checked: Vitals = dict(vitals)
    warnings: list[str] = []
    found = _Notes(notes)
    _check_pressure(checked, found, warnings)
    for key in SINGLE_VITALS:
        _check_single(key, checked, found, warnings)
    return checked, warnings


def _check_single(key: str, vitals: Vitals, notes: _Notes, warnings: list[str]) -> None:
    value = vitals.get(key)
    if value is None:
        return
    mention = notes.find(_as_decimal(value))
    if mention is None:
        vitals[key] = None
        warnings.append(
            NOT_IN_NOTES.format(label=LABELS[key], value=_format(value), unit=UNITS[key])
        )
    elif not _in_range(key, mention.value):
        vitals[key] = None
        warnings.append(OUT_OF_RANGE.format(label=LABELS[key], raw=mention.raw))


def _check_pressure(vitals: Vitals, notes: _Notes, warnings: list[str]) -> None:
    systolic, diastolic = vitals.get("ta_systolique"), vitals.get("ta_diastolique")
    given_as_pair = systolic is not None and diastolic is not None
    if systolic is not None and diastolic is not None:
        pair = _match_pair(_as_decimal(systolic), _as_decimal(diastolic), notes)
        if pair is not None:
            _keep_pair(vitals, pair, warnings)
            return
    for key, value in (("ta_systolique", systolic), ("ta_diastolique", diastolic)):
        if value is not None and not given_as_pair and _half_of_written_pair(key, value, notes):
            # The notes hold the whole pair but the model gave half of it: drop it.
            vitals[key] = None
            warnings.append(PAIR_DROPPED.format(label=LABELS[key], value=_format(value)))
            return
    # Not written as one pair: each number must be in the notes on its own, in mmHg.
    _check_single("ta_systolique", vitals, notes, warnings)
    _check_single("ta_diastolique", vitals, notes, warnings)
    systolic, diastolic = vitals.get("ta_systolique"), vitals.get("ta_diastolique")
    if given_as_pair and (systolic is None) != (diastolic is None):
        # Half of a blood pressure is never kept: drop the value that passed too.
        for key, value in (("ta_systolique", systolic), ("ta_diastolique", diastolic)):
            if value is not None:
                vitals[key] = None
                warnings.append(PAIR_DROPPED.format(label=LABELS[key], value=_format(value)))
    elif systolic is not None and diastolic is not None and systolic <= diastolic:
        vitals["ta_systolique"] = vitals["ta_diastolique"] = None
        warnings.append(INCONSISTENT.format(raw=f"{_format(systolic)}/{_format(diastolic)}"))


def _is_cmhg(pair: _Pair) -> bool:
    return pair.first <= CMHG_MAX and pair.second <= CMHG_MAX


def _half_of_written_pair(key: str, value: Number, notes: _Notes) -> bool:
    """True when this lone value is one half of a blood pressure written in the notes."""
    given = _as_decimal(value)
    for pair in notes.pairs:
        slot = pair.first if key == "ta_systolique" else pair.second
        if slot == given or (_is_cmhg(pair) and slot * CMHG_FACTOR == given):
            return True
    return False


def _match_pair(systolic: Decimal, diastolic: Decimal, notes: _Notes) -> _Pair | None:
    """The pair of the notes the model read this blood pressure from, if any."""
    for pair in notes.pairs:
        if (pair.first, pair.second) == (systolic, diastolic):
            return pair
        scaled = (pair.first * CMHG_FACTOR, pair.second * CMHG_FACTOR)
        if _is_cmhg(pair) and scaled == (systolic, diastolic):
            return pair
    return None


def _keep_pair(vitals: Vitals, pair: _Pair, warnings: list[str]) -> None:
    factor = CMHG_FACTOR if _is_cmhg(pair) else Decimal(1)
    systolic, diastolic = pair.first * factor, pair.second * factor
    vitals["ta_systolique"] = vitals["ta_diastolique"] = None
    if not (_in_range("ta_systolique", systolic) and _in_range("ta_diastolique", diastolic)):
        warnings.append(OUT_OF_RANGE.format(label="TA", raw=pair.raw))
    elif systolic <= diastolic:
        warnings.append(INCONSISTENT.format(raw=pair.raw))
    else:
        vitals["ta_systolique"], vitals["ta_diastolique"] = _number(systolic), _number(diastolic)
        if factor != 1:
            warnings.append(
                CMHG_READ.format(
                    raw=pair.raw, systolic=_format(systolic), diastolic=_format(diastolic)
                )
            )
