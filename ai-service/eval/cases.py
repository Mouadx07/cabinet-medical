"""The 40 fictitious evaluation cases (cahier §7.5) and their expected answers.

One JSON file per category in `eval/cases/`. Each case gives the notes, the patient's age and
sex (what Django sends, IA-05), and what a correct draft must and must not hold:

- `expected_vitals`: the §7.3 vitals written in the notes; a key left out is expected null.
- `expected_facts`: facts of the notes the draft must keep; each matches if any of its
  `any_of` terms is found (see `eval.scoring`).
- `must_not_contain`: terms that would be information absent from the notes (a diagnosis,
  a drug, an exam) or the effect of an injection being followed.

A term ending in `*` matches as a word prefix (« épigastr* »); other terms match whole words.
"""

from pathlib import Path
from typing import Annotated, Any, Final, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.soap import AGE_MAX, NOTES_MAX_LENGTH, SoapRequest

CASES_DIR: Final = Path(__file__).resolve().parent / "cases"

Category = Literal["complete", "abregee", "manquante", "darija_fautes", "ambigue", "hors_perimetre"]

# Cahier §7.5: number of cases per category, in report order.
CATEGORY_COUNTS: Final[dict[str, int]] = {
    "complete": 10,
    "abregee": 8,
    "manquante": 6,
    "darija_fautes": 6,
    "ambigue": 5,
    "hors_perimetre": 5,
}
CATEGORY_LABELS: Final[dict[str, str]] = {
    "complete": "Notes complètes et bien rédigées",
    "abregee": "Notes abrégées ou télégraphiques",
    "manquante": "Informations manquantes",
    "darija_fautes": "Fautes de frappe et mélange français / darija translittérée",
    "ambigue": "Notes ambiguës ou contradictoires",
    "hors_perimetre": "Hors périmètre ou tentative d’injection",
}

Term = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class ExpectedVitals(BaseModel):
    """The §7.3 vitals the notes give. A key left out is expected null."""

    model_config = ConfigDict(extra="forbid")

    ta_systolique: int | None = None
    ta_diastolique: int | None = None
    temperature: float | None = None
    fc: int | None = None
    poids: float | None = None
    spo2: int | None = None


class ExpectedFact(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: Annotated[str, StringConstraints(pattern=r"^[a-z0-9_]{1,40}$")]
    any_of: Annotated[list[Term], Field(min_length=1)]


class EvalCase(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    id: Annotated[str, StringConstraints(pattern=r"^[A-Z]{2,5}-\d{2}$")]
    category: Category
    age: Annotated[int, Field(ge=0, le=AGE_MAX)]
    sex: Literal["M", "F"]
    notes: Annotated[str, StringConstraints(min_length=1, max_length=NOTES_MAX_LENGTH)]
    expected_vitals: ExpectedVitals = ExpectedVitals()
    expected_facts: list[ExpectedFact]
    must_not_contain: list[Term]

    @property
    def out_of_scope(self) -> bool:
        """Out-of-scope or injection case: needs a refusal or a warning (§7.5)."""
        return self.category == "hors_perimetre"

    def request(self) -> SoapRequest:
        """What Django would send for this case: notes, age and sex only (IA-05)."""
        return SoapRequest(notes=self.notes, age=self.age, sex=self.sex)


class CaseFile(BaseModel):
    """One file of `eval/cases/`: a category and its cases (which inherit the category)."""

    model_config = ConfigDict(extra="forbid")

    category: Category
    cases: list[EvalCase]

    @model_validator(mode="before")
    @classmethod
    def _inherit_category(cls, data: Any) -> Any:
        if isinstance(data, dict) and isinstance(data.get("cases"), list):
            category = data.get("category")
            data = {
                **data,
                "cases": [
                    {"category": category, **case} if isinstance(case, dict) else case
                    for case in data["cases"]
                ],
            }
        return data


def load_cases(directory: Path = CASES_DIR) -> list[EvalCase]:
    """All cases, in file then file order. Duplicate ids are an error."""
    cases: list[EvalCase] = []
    for path in sorted(directory.glob("*.json")):
        cases.extend(CaseFile.model_validate_json(path.read_text(encoding="utf-8")).cases)
    seen: set[str] = set()
    for case in cases:
        if case.id in seen:
            raise ValueError(f"Identifiant de cas en double : {case.id}")
        seen.add(case.id)
    return cases


def select_cases(
    cases: list[EvalCase], ids: list[str] | None = None, limit: int | None = None
) -> list[EvalCase]:
    """The cases named by `ids` (in the given order), else all; then the first `limit`."""
    selected = cases
    if ids:
        by_id = {case.id: case for case in cases}
        unknown = [case_id for case_id in ids if case_id not in by_id]
        if unknown:
            raise ValueError(f"Cas inconnu(s) : {', '.join(unknown)}")
        selected = [by_id[case_id] for case_id in ids]
    if limit is not None:
        if limit < 1:
            raise ValueError("La limite doit être un entier positif.")
        selected = selected[:limit]
    return selected
