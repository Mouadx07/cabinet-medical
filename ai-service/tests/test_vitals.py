"""Vitals of an AI draft: grounding in the notes and RG-15 ranges (§7.3, RG-15)."""

from typing import Any

import pytest

from app.vitals import check_vitals

EMPTY: dict[str, Any] = {
    "ta_systolique": None,
    "ta_diastolique": None,
    "temperature": None,
    "fc": None,
    "poids": None,
    "spo2": None,
}
RANGE_SUFFIX = "hors plage RG-15 : non reprise, à vérifier"
INCONSISTENT_SUFFIX = "incohérente (systolique ≤ diastolique) : non reprise, à vérifier"


def vitals(**values: Any) -> dict[str, Any]:
    return {**EMPTY, **values}


def test_ia02_absent_values_stay_null_without_warning():
    assert check_vitals(vitals(), "Toux sèche.") == (vitals(), [])


def test_ia02_values_written_in_notes_are_kept():
    notes = "TA 135/85 mmHg, T° 38,2°C, FC 72 bpm, poids 82 kg, SpO2 97%."
    given = vitals(ta_systolique=135, ta_diastolique=85, temperature=38.2, fc=72, poids=82, spo2=97)

    assert check_vitals(given, notes) == (given, [])


@pytest.mark.parametrize(
    ("notes", "key", "value"),
    [
        ("Température 38,2", "temperature", 38.2),
        ("T 38.2", "temperature", 38.2),
        ("38,2°C", "temperature", 38.2),
        ("38,2 °C", "temperature", 38.2),
        ("T° 39°", "temperature", 39),
        ("T° 37°5", "temperature", 37.5),
        ("poids : 82kg", "poids", 82),
        ("pèse 82,5 kg", "poids", 82.5),
        ("FC 72/min", "fc", 72),
        ("pouls à 72 bpm", "fc", 72),
        ("SpO2 = 97 %", "spo2", 97),
    ],
)
def test_ia02_french_commas_and_units_next_to_number_are_accepted(notes, key, value):
    checked, warnings = check_vitals(vitals(**{key: value}), notes)

    assert checked[key] == value
    assert warnings == []


@pytest.mark.parametrize(
    ("key", "value", "expected"),
    [
        ("fc", 110, "FC 110 bpm absente de vos notes : non reprise"),
        ("temperature", 37.5, "Température 37,5 °C absente de vos notes : non reprise"),
        ("poids", 70, "Poids 70 kg absente de vos notes : non reprise"),
        ("spo2", 98, "SpO2 98 % absente de vos notes : non reprise"),
        ("ta_systolique", 140, "TA systolique 140 mmHg absente de vos notes : non reprise"),
    ],
)
def test_ia02_vital_absent_from_notes_is_nulled_with_warning(key, value, expected):
    checked, warnings = check_vitals(vitals(**{key: value}), "FC 72, T° 38,2, poids 82 kg.")

    assert checked[key] is None
    assert warnings == [expected]


def test_ia02_number_inside_a_longer_number_does_not_count():
    checked, warnings = check_vitals(vitals(fc=202, temperature=38.2), "Vu le 12/03/2026, T 38,25.")

    assert checked == vitals()
    assert len(warnings) == 2


@pytest.mark.parametrize(
    ("notes", "key", "value", "expected"),
    [
        ("FC 260/min", "fc", 260, "FC 260/min"),
        ("FC 19", "fc", 19, "FC 19"),
        ("T° 45°C", "temperature", 45, "Température 45°C"),
        ("T 31,9", "temperature", 31.9, "Température 31,9"),
        ("poids 400 kg", "poids", 400, "Poids 400 kg"),
        ("poids 0,4 kg", "poids", 0.4, "Poids 0,4 kg"),
        ("SpO2 49 %", "spo2", 49, "SpO2 49 %"),
        ("SpO2 101%", "spo2", 101, "SpO2 101%"),
    ],
)
def test_rg15_out_of_range_vital_is_nulled_quoting_raw_value(notes, key, value, expected):
    checked, warnings = check_vitals(vitals(**{key: value}), notes)

    assert checked[key] is None
    assert warnings == [f"{expected} {RANGE_SUFFIX}"]


@pytest.mark.parametrize(
    ("notes", "values"),
    [
        ("TA 260/30", {"ta_systolique": 260, "ta_diastolique": 30}),
        ("TA 51/50", {"ta_systolique": 51, "ta_diastolique": 50}),
        ("TA 170/160", {"ta_systolique": 170, "ta_diastolique": 160}),
        ("FC 20", {"fc": 20}),
        ("FC 250", {"fc": 250}),
        ("T 32", {"temperature": 32}),
        ("T 43", {"temperature": 43}),
        ("poids 0,5 kg", {"poids": 0.5}),
        ("poids 350 kg", {"poids": 350}),
        ("SpO2 50", {"spo2": 50}),
        ("SpO2 100", {"spo2": 100}),
    ],
)
def test_rg15_bounds_are_inclusive(notes, values):
    assert check_vitals(vitals(**values), notes) == (vitals(**values), [])


@pytest.mark.parametrize(
    ("notes", "systolic", "diastolic", "raw"),
    [
        ("TA 300/80", 300, 80, "300/80"),
        ("TA 120/20 mmHg", 120, 20, "120/20 mmHg"),
        ("TA 140/165", 140, 165, "140/165"),
        ("TA 49/30", 49, 30, "49/30"),
    ],
)
def test_rg15_out_of_range_pressure_drops_the_pair_quoting_raw(notes, systolic, diastolic, raw):
    checked, warnings = check_vitals(
        vitals(ta_systolique=systolic, ta_diastolique=diastolic), notes
    )

    assert (checked["ta_systolique"], checked["ta_diastolique"]) == (None, None)
    assert warnings == [f"TA {raw} {RANGE_SUFFIX}"]


def test_rg15_user_example_message_is_exact():
    _, warnings = check_vitals(vitals(ta_systolique=300, ta_diastolique=80), "TA 300/80")

    assert warnings == ["TA 300/80 hors plage RG-15 : non reprise, à vérifier"]


@pytest.mark.parametrize(("notes", "raw"), [("TA 80/120", "80/120"), ("TA 90/90", "90/90")])
def test_rg15_systolic_not_above_diastolic_nulls_both(notes, raw):
    first, second = (int(n) for n in raw.split("/"))
    checked, warnings = check_vitals(vitals(ta_systolique=first, ta_diastolique=second), notes)

    assert (checked["ta_systolique"], checked["ta_diastolique"]) == (None, None)
    assert warnings == [f"TA {raw} {INCONSISTENT_SUFFIX}"]


def test_rg15_inconsistent_pressure_written_separately_nulls_both():
    notes = "systolique 80, diastolique 120"
    checked, warnings = check_vitals(vitals(ta_systolique=80, ta_diastolique=120), notes)

    assert (checked["ta_systolique"], checked["ta_diastolique"]) == (None, None)
    assert warnings == [f"TA 80/120 {INCONSISTENT_SUFFIX}"]


@pytest.mark.parametrize(
    ("notes", "given", "expected", "warning"),
    [
        ("TA 13/8", (130, 80), (130, 80), "TA notée 13/8, interprétée 130/80 mmHg"),
        ("TA 13/8", (13, 8), (130, 80), "TA notée 13/8, interprétée 130/80 mmHg"),
        ("TA 12,5/8", (125, 80), (125, 80), "TA notée 12,5/8, interprétée 125/80 mmHg"),
        (
            "TA 14 / 9 cmHg",
            (140, 90),
            (140, 90),
            "TA notée 14 / 9 cmHg, interprétée 140/90 mmHg",
        ),
    ],
)
def test_ia02_pressure_in_cmhg_is_converted_with_warning(notes, given, expected, warning):
    checked, warnings = check_vitals(vitals(ta_systolique=given[0], ta_diastolique=given[1]), notes)

    assert (checked["ta_systolique"], checked["ta_diastolique"]) == expected
    assert warnings == [warning]


def test_rg15_cmhg_pressure_out_of_range_after_conversion_quotes_raw():
    checked, warnings = check_vitals(vitals(ta_systolique=300, ta_diastolique=20), "TA 30/2")

    assert (checked["ta_systolique"], checked["ta_diastolique"]) == (None, None)
    assert warnings == [f"TA 30/2 {RANGE_SUFFIX}"]


def test_ia02_pressure_written_separately_is_kept():
    notes = "TA systolique 125, diastolique 85."
    given = vitals(ta_systolique=125, ta_diastolique=85)

    assert check_vitals(given, notes) == (given, [])


def test_ia02_pressure_not_in_notes_is_nulled():
    checked, warnings = check_vitals(vitals(ta_systolique=120, ta_diastolique=80), "TA 13/7")

    assert (checked["ta_systolique"], checked["ta_diastolique"]) == (None, None)
    assert warnings == [
        "TA systolique 120 mmHg absente de vos notes : non reprise",
        "TA diastolique 80 mmHg absente de vos notes : non reprise",
    ]


def test_ia02_single_pressure_value_is_checked_alone():
    checked, warnings = check_vitals(vitals(ta_systolique=150), "systolique 150")

    assert checked["ta_systolique"] == 150
    assert warnings == []


@pytest.mark.parametrize(
    ("notes", "given", "warnings"),
    [
        (
            "TA 120/80",
            (120, 85),
            [
                "TA diastolique 85 mmHg absente de vos notes : non reprise",
                "TA systolique 120 mmHg non reprise : la TA se reprend en entier, à vérifier",
            ],
        ),
        (
            "TA 120, diastolique 200",
            (120, 200),
            [
                f"TA diastolique 200 {RANGE_SUFFIX}",
                "TA systolique 120 mmHg non reprise : la TA se reprend en entier, à vérifier",
            ],
        ),
        (
            "systolique 400, diastolique 80",
            (400, 80),
            [
                f"TA systolique 400 {RANGE_SUFFIX}",
                "TA diastolique 80 mmHg non reprise : la TA se reprend en entier, à vérifier",
            ],
        ),
    ],
)
def test_rg15_half_valid_pressure_drops_both_values(notes, given, warnings):
    checked, found = check_vitals(vitals(ta_systolique=given[0], ta_diastolique=given[1]), notes)

    assert (checked["ta_systolique"], checked["ta_diastolique"]) == (None, None)
    assert found == warnings


def test_ia02_degree_notation_without_digit_after_is_not_a_decimal():
    checked, warnings = check_vitals(vitals(temperature=39.5), "T° 39° 5 jours de toux")

    assert checked["temperature"] is None
    assert warnings == ["Température 39,5 °C absente de vos notes : non reprise"]


@pytest.mark.parametrize(
    ("notes", "given", "warning"),
    [
        ("TA 120/80", {"ta_systolique": 120}, "TA systolique 120"),
        ("TA 120/80", {"ta_diastolique": 80}, "TA diastolique 80"),
        ("TA 13/8", {"ta_systolique": 130}, "TA systolique 130"),
    ],
)
def test_rg15_lone_value_of_a_written_pair_is_dropped(notes, given, warning):
    checked, warnings = check_vitals(vitals(**given), notes)

    assert (checked["ta_systolique"], checked["ta_diastolique"]) == (None, None)
    assert warnings == [f"{warning} mmHg non reprise : la TA se reprend en entier, à vérifier"]


def test_ia02_rounded_degree_notation_is_not_grounded():
    checked, warnings = check_vitals(vitals(temperature=39), "T° 39°5")

    assert checked["temperature"] is None
    assert warnings == ["Température 39 °C absente de vos notes : non reprise"]
