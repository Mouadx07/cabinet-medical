import { BillingAct } from '../../../core/api/models/billing-act';
import { CashClosing } from '../../../core/api/models/cash-closing';
import { Invoice } from '../../../core/api/models/invoice';
import { InvoiceSummary } from '../../../core/api/models/invoice-summary';
import { Payment } from '../../../core/api/models/payment';
import { AmoSimulation } from '../../../core/api/models/amo-simulation';

/** Fictitious acts of the catalog (API shape of `GET /api/billing/acts`). */
export const ACTS: BillingAct[] = [
  { id: 'act-c', code: 'C', label: 'Consultation', price: '200.00' },
  { id: 'act-ecg', code: 'ECG', label: 'Électrocardiogramme', price: '150.00' },
];

/** A draft invoice of the tests (API shape of `GET /api/invoices/<id>`). */
export function anInvoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    consultation: null,
    created_at: '2026-12-05T09:00:00Z',
    updated_at: '2026-12-05T09:00:00Z',
    credit_notes: [],
    credited: '0.00',
    discount: '0.00',
    discount_type: 'amount',
    discount_value: '0.00',
    is_archived: false,
    issued_at: null,
    lines: [
      {
        id: 'line-1',
        act: 'act-c',
        act_code: 'C',
        label: 'Consultation',
        position: 1,
        quantity: 1,
        unit_price: '200.00',
        amount: '200.00',
      },
    ],
    number: null,
    paid: '0.00',
    patient: { id: 'p-1', file_number: 'P-2026-00012', first_name: 'Youssef', last_name: 'Amrani' },
    payments: [],
    remaining: '200.00',
    status: 'draft',
    status_label: 'Brouillon',
    subtotal: '200.00',
    total: '200.00',
    version: 1,
    ...overrides,
  };
}

/** The same invoice once issued (FAC number, immutable, RG-21/RG-22). */
export function anIssuedInvoice(overrides: Partial<Invoice> = {}): Invoice {
  return anInvoice({
    number: 'FAC-2026-00012',
    issued_at: '2026-12-05T10:00:00Z',
    status: 'issued',
    status_label: 'Émise',
    version: 2,
    ...overrides,
  });
}

export function aPayment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: 'pay-1',
    amount: '120.00',
    mode: 'cash',
    paid_on: '2026-12-05',
    reference: '',
    received_by: 'u-1',
    received_by_name: 'Hind Alaoui',
    created_at: '2026-12-05T10:05:00Z',
    ...overrides,
  };
}

export function aSummary(rows: Partial<InvoiceSummary>[]): InvoiceSummary[] {
  return rows.map((row) => ({
    status: 'issued',
    status_label: 'Émise',
    count: 1,
    total: '0.00',
    remaining: '0.00',
    ...row,
  }));
}

export function aCashClosing(overrides: Partial<CashClosing> = {}): CashClosing {
  const zero = { count: 0, paid: '0.00', refunded: '0.00', net: '0.00' };
  return {
    date: '2026-12-05',
    modes: [
      {
        mode: 'cash',
        mode_label: 'Espèces',
        count: 2,
        paid: '300.00',
        refunded: '50.00',
        net: '250.00',
      },
      {
        mode: 'card',
        mode_label: 'Carte',
        count: 1,
        paid: '200.00',
        refunded: '0.00',
        net: '200.00',
      },
      { mode: 'cheque', mode_label: 'Chèque', ...zero },
      { mode: 'transfer', mode_label: 'Virement', ...zero },
    ],
    payment_count: 3,
    total_paid: '500.00',
    total_refunded: '50.00',
    net: '450.00',
    ...overrides,
  };
}

/** AMO simulation of `anInvoice()` for a CNSS patient (EF-64): 70 % of an 80,00 base. */
export function aSimulation(overrides: Partial<AmoSimulation> = {}): AmoSimulation {
  return {
    organism: 'CNSS',
    organism_label: 'CNSS',
    registration_number: '123456789',
    is_ald: false,
    lines: [
      {
        position: 1,
        act_code: 'C',
        label: 'Consultation',
        quantity: 1,
        amount: '200.00',
        base: '80.00',
        rate: '70.00',
        reimbursed: '56.00',
        rule_missing: false,
        to_verify: true,
      },
    ],
    net_total: '200.00',
    reimbursed: '56.00',
    patient_part: '144.00',
    to_verify: true,
    ...overrides,
  };
}
