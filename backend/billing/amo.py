"""AMO reimbursement simulation and care sheet (M-14: EF-63 → EF-65, D-60).

Simulation (EF-64), computed live from the current rules (never stored: a rule change
changes the next simulation, and an issued invoice stays untouched, RG-21):
- each line uses the active rule of its act for the patient's organism; without coverage,
  without a rule or with an inactive one, the line reimburses nothing (`rule_missing`);
- the rate is the rule's « Taux ALD » for an ALD patient, else its « Taux » (D-60);
- reimbursed = rate % of min(unit price, base) x quantity, rounded half up to the centime:
  the base is the reference tariff of one unit, and an act billed below it is reimbursed on
  its price;
- the invoice's discount and credit notes lower what was billed, so the total reimbursed is
  capped at the net total (total - credit notes): an organism never pays more than the fee;
- patient part = net total - reimbursed.

Care sheet (EF-65): an issued, not cancelled invoice of a covered patient; administrative
data only (D-11). Each print is audited (EF-57 « impression »).
"""

from decimal import Decimal
from typing import Any, TypedDict

from django.utils import timezone

from audit.models import AuditAction, AuditResult
from audit.services import log
from billing.models import ZERO, Invoice, InvoiceStatus
from billing.services import CANCELLED, HUNDRED, NOT_ISSUED, money
from common.errors import ConflictError
from documents import pdf
from patients.models import CoverageOrganism
from settings_app.models import DoctorProfile, ReimbursementRule

NOT_COVERED = (
    "Ce patient n’a pas de couverture : renseignez son organisme sur sa fiche avant "
    "d’imprimer une feuille de soins."
)


class SimulationLine(TypedDict):
    position: int
    act_code: str
    label: str
    quantity: int
    amount: Decimal
    base: Decimal | None
    rate: Decimal | None
    reimbursed: Decimal
    rule_missing: bool
    to_verify: bool


class Simulation(TypedDict):
    organism: str
    organism_label: str
    registration_number: str
    is_ald: bool
    lines: list[SimulationLine]
    net_total: Decimal
    reimbursed: Decimal
    patient_part: Decimal
    to_verify: bool


def _rules(invoice: Invoice, organism: str) -> dict[Any, ReimbursementRule]:
    if organism == CoverageOrganism.NONE:
        return {}
    act_ids = [line.act_id for line in invoice.lines.all()]
    rules = ReimbursementRule.objects.filter(act_id__in=act_ids, organism=organism, is_active=True)
    return {rule.act_id: rule for rule in rules}


def simulate(invoice: Invoice) -> Simulation:
    patient = invoice.patient
    organism = patient.coverage_organism
    rules = _rules(invoice, organism)
    lines: list[SimulationLine] = []
    for line in invoice.lines.select_related("act").order_by("position"):
        rule = rules.get(line.act_id)
        if rule is None:
            base = rate = None
            reimbursed = ZERO
        else:
            base = rule.base
            rate = rule.ald_rate if patient.is_ald else rule.rate
            reimbursed = money(min(line.unit_price, base) * line.quantity * rate / HUNDRED)
        lines.append(
            {
                "position": line.position,
                "act_code": line.act.code,
                "label": line.label,
                "quantity": line.quantity,
                "amount": line.amount,
                "base": base,
                "rate": rate,
                "reimbursed": reimbursed,
                "rule_missing": rule is None,
                "to_verify": bool(rule and rule.to_verify),
            }
        )
    net_total = invoice.net_total
    reimbursed = min(sum((line["reimbursed"] for line in lines), ZERO), net_total)
    return {
        "organism": organism,
        "organism_label": str(CoverageOrganism(organism).label),
        "registration_number": patient.registration_number,
        "is_ald": patient.is_ald,
        "lines": lines,
        "net_total": net_total,
        "reimbursed": reimbursed,
        "patient_part": net_total - reimbursed,
        "to_verify": any(line["to_verify"] for line in lines),
    }


def print_care_sheet(actor: Any, invoice: Invoice) -> bytes:
    """EF-65: the care sheet PDF of an issued invoice, pre-filled from its consultation."""
    if invoice.number is None or invoice.issued_at is None:  # a draft (RG-22)
        raise ConflictError("invoice_not_issued", NOT_ISSUED)
    if invoice.status == InvoiceStatus.CANCELLED:
        raise ConflictError("invoice_cancelled", CANCELLED)
    patient = invoice.patient
    if patient.coverage_organism == CoverageOrganism.NONE:
        raise ConflictError("patient_not_covered", NOT_COVERED)
    consultation = invoice.consultation
    doctor = consultation.doctor if consultation else None
    profile = DoctorProfile.objects.filter(user_id=doctor.pk).first() if doctor else None
    care_at = consultation.date if consultation else invoice.issued_at
    content = pdf.care_sheet_pdf(
        {
            "invoice_number": invoice.number,
            "issued_at": invoice.issued_at,
            "care_date": timezone.localtime(care_at).date(),
            "patient": patient,
            "organism": patient.get_coverage_organism_display(),
            "registration_number": patient.registration_number,
            "is_ald": patient.is_ald,
            "doctor_name": str(doctor.get_full_name() or doctor.email) if doctor else "",
            "doctor_inpe": profile.inpe if profile else "",
            "acts": [
                {
                    "code": line.act.code,
                    "label": line.label,
                    "quantity": line.quantity,
                    "amount": line.amount,
                }
                for line in invoice.lines.select_related("act").order_by("position")
            ],
            "total": invoice.net_total,
        }
    )
    log(
        actor,
        AuditAction.DOCUMENT_PRINT,
        invoice,
        AuditResult.SUCCESS,
        {"kind": "care_sheet", "number": invoice.number},
    )
    return content
