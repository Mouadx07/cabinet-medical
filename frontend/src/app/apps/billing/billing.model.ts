import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

import { RoleEnum } from '../../core/api/models/role-enum';
import { InvoicesList$Params } from '../../core/api/fn/invoices/invoices-list';
import { DiscountTypeEnum } from '../../core/api/models/discount-type-enum';
import { Invoice } from '../../core/api/models/invoice';
import { InvoicePatient } from '../../core/api/models/invoice-patient';
import { InvoiceStatusEnum } from '../../core/api/models/invoice-status-enum';
import { InvoiceSummary } from '../../core/api/models/invoice-summary';
import { PaymentModeEnum } from '../../core/api/models/payment-mode-enum';
import { fr } from '../../i18n/fr';
import { ControlPanelState, FilterOption } from '../../ui/control-panel/control-panel.state';
import { ListColumn, ListGroup, StatusOption } from '../../ui/list-view/list-view.model';
import { patientName, todayIso } from '../patients/patients.model';

const text = fr.pages.billing;

export const BILLING_URL = '/apps/billing';
export const CASH_CLOSING_URL = `${BILLING_URL}/cloture`;
export const NEW_INVOICE_URL = `${BILLING_URL}/nouvelle`;

export const invoiceUrl = (invoice: Pick<Invoice, 'id'>): string => `${BILLING_URL}/${invoice.id}`;

// --- Roles (cahier §3.2, the same matrix as the API) -----------------------------------------

/** « Créer une facture, enregistrer un paiement » (billing.manage). */
export const canManageBilling = (role: RoleEnum | null | undefined): boolean =>
  role === 'MEDECIN' || role === 'SECRETAIRE';

/** « Émettre un avoir » (billing.issue_credit_note). */
export const canIssueCreditNote = (role: RoleEnum | null | undefined): boolean =>
  role === 'MEDECIN' || role === 'RESPONSABLE';

// --- Statuses and modes (RG-24, EF-48) -------------------------------------------------------

/** Workflow order of the computed statuses (RG-24): also the order of the list groups. */
export const STATUS_ORDER: readonly InvoiceStatusEnum[] = [
  'draft',
  'issued',
  'partially_paid',
  'paid',
  'cancelled',
];

export const INVOICE_STATUSES: Readonly<Record<InvoiceStatusEnum, StatusOption>> = {
  draft: { label: text.statuses.draft, tone: 'neutral' },
  issued: { label: text.statuses.issued, tone: 'info' },
  partially_paid: { label: text.statuses.partially_paid, tone: 'warning' },
  paid: { label: text.statuses.paid, tone: 'success' },
  cancelled: { label: text.statuses.cancelled, tone: 'danger' },
};

/** Steps of the form's status bar; « Annulée » replaces the payment steps when it applies. */
export function statusSteps(status: InvoiceStatusEnum): { value: string; label: string }[] {
  const steps: InvoiceStatusEnum[] =
    status === 'cancelled'
      ? ['draft', 'issued', 'cancelled']
      : ['draft', 'issued', 'partially_paid', 'paid'];
  return steps.map((value) => ({ value, label: INVOICE_STATUSES[value].label }));
}

export const PAYMENT_MODES: readonly PaymentModeEnum[] = ['cash', 'card', 'cheque', 'transfer'];

export const modeLabel = (mode: string | null | undefined): string =>
  mode && mode in text.modes ? text.modes[mode as PaymentModeEnum] : '';

// --- Names --------------------------------------------------------------------------------------

export const invoicePatientName = (patient: InvoicePatient): string => patientName(patient);

/** « Facture FAC-2026-00012 » or « Facture brouillon de Youssef Amrani ». */
export const invoiceName = (invoice: Pick<Invoice, 'number' | 'patient'>): string =>
  text.invoiceName(invoice.number, invoicePatientName(invoice.patient));

// --- List (EF-46, EF-50) ------------------------------------------------------------------------

const STATUS_PREFIX = 'status:';

export const INVOICE_FILTERS: readonly FilterOption[] = [
  ...STATUS_ORDER.map((status) => ({
    id: STATUS_PREFIX + status,
    label: INVOICE_STATUSES[status].label,
    group: text.statusGroup,
  })),
  { id: 'period:today', label: text.filters.today, group: text.periodGroup, exclusive: true },
  { id: 'period:month', label: text.filters.month, group: text.periodGroup, exclusive: true },
  { id: 'archived', label: text.filters.archived, group: text.archivedGroup },
];

export const INVOICE_COLUMNS: readonly ListColumn<Invoice>[] = [
  {
    key: 'number',
    label: text.columns.number,
    value: (invoice) => invoice.number ?? text.draftNumber,
  },
  {
    key: 'patient',
    label: text.columns.patient,
    avatar: true,
    value: (invoice) => invoicePatientName(invoice.patient),
  },
  {
    key: 'file_number',
    label: text.columns.fileNumber,
    muted: true,
    value: (invoice) => invoice.patient.file_number,
  },
  { key: 'issued_at', label: text.columns.issuedAt, type: 'date' },
  { key: 'total', label: text.columns.total, type: 'money', sum: true },
  { key: 'remaining', label: text.columns.remaining, type: 'money', sum: true },
  { key: 'status', label: text.columns.status, type: 'status', statuses: INVOICE_STATUSES },
];

/** API query of the invoice list from the control panel (and the `patient` of the URL). */
export function invoicesListParams(
  state: Pick<ControlPanelState, 'filters' | 'search' | 'page'>,
  patient: string | null,
  today: string = todayIso(),
): InvoicesList$Params {
  const params: InvoicesList$Params = { page: state.page };
  const statuses = state.filters
    .filter((id) => id.startsWith(STATUS_PREFIX))
    .map((id) => id.slice(STATUS_PREFIX.length) as InvoiceStatusEnum);
  if (statuses.length > 0) params.status = statuses;
  if (state.filters.includes('period:today')) {
    params.issued_from = today;
    params.issued_to = today;
  } else if (state.filters.includes('period:month')) {
    params.issued_from = `${today.slice(0, 8)}01`;
    params.issued_to = today;
  }
  if (state.filters.includes('archived')) params.archived = 'true';
  const term = state.search.at(-1)?.trim();
  if (term) params.number = term.slice(0, 14);
  if (patient) params.patient = patient;
  return params;
}

/**
 * Groups of one page of invoices, by status in workflow order (RG-24). Counts and sums come
 * from the server summary (every invoice of the filter, not only this page), so a group's
 * totals are exact even when its rows span several pages.
 */
export function invoiceGroups(
  rows: readonly Invoice[],
  summary: readonly InvoiceSummary[] | null,
): ListGroup<Invoice>[] {
  return STATUS_ORDER.flatMap((status) => {
    const groupRows = rows.filter((invoice) => invoice.status === status);
    if (groupRows.length === 0) return [];
    const server = summary?.find((row) => row.status === status);
    return [
      {
        key: status,
        label: INVOICE_STATUSES[status].label,
        count: server?.count ?? groupRows.length,
        rows: groupRows,
        aggregates: server ? { total: server.total, remaining: server.remaining } : undefined,
      },
    ];
  });
}

// --- Exact decimal amounts (integer centimes) -------------------------------------------------

/** French or API decimal (« 12,5 », « 12.50 ») with up to 2 decimals, never negative. */
export const MONEY_PATTERN = /^\d{1,8}(?:[.,]\d{1,2})?$/;

/** « 12,5 » / « 12.50 » → 1250 centimes; `null` when not a valid amount. */
export function toCents(value: string | null | undefined): number | null {
  const textValue = (value ?? '').trim();
  if (!MONEY_PATTERN.test(textValue)) return null;
  const [units, cents = ''] = textValue.replace(',', '.').split('.');
  return Number(units) * 100 + Number(cents.padEnd(2, '0'));
}

/** 1250 → « 12.50 » (API decimal). */
export function fromCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(cents);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
}

/** « 12,5 » → « 12.50 » for the API. */
export function toApiMoney(value: string): string {
  return fromCents(toCents(value) ?? 0);
}

/** « 150.00 » → « 150,00 » for a French input. */
export const toInputMoney = (value: string): string => value.replace('.', ',');

export interface DraftLineValue {
  readonly unitPrice: string | null;
  readonly quantity: number | null;
}

export interface DraftPreview {
  readonly subtotal: string;
  readonly discount: string;
  readonly total: string;
  /** RG-20: a discount above the subtotal is refused by the server. */
  readonly discountTooHigh: boolean;
}

/**
 * Totals shown while the draft is edited (RG-20: Σ quantity × unit price − discount, a %
 * discount rounded half up to the centime). Display only: the server recomputes on save.
 */
export function draftPreview(
  lines: readonly DraftLineValue[],
  discountType: DiscountTypeEnum,
  discountValue: string,
): DraftPreview {
  const subtotal = lines.reduce((sum, line) => {
    const price = toCents(line.unitPrice);
    const quantity = Number.isInteger(line.quantity) ? (line.quantity as number) : 0;
    return price === null ? sum : sum + price * quantity;
  }, 0);
  const value = toCents(discountValue) ?? 0;
  // value is in hundredths: a % of 12,5 is 1250 → subtotal × 1250 / 10 000, half up.
  const discount =
    discountType === 'percent' ? Math.floor((subtotal * value + 5000) / 10000) : value;
  const discountTooHigh = discount > subtotal;
  return {
    subtotal: fromCents(subtotal),
    discount: fromCents(discount),
    total: fromCents(Math.max(subtotal - discount, 0)),
    discountTooHigh,
  };
}

/** What can still be credited on an issued invoice (RG-25: Σ credit notes ≤ total). */
export function creditable(invoice: Pick<Invoice, 'total' | 'credited'>): string {
  return fromCents((toCents(invoice.total) ?? 0) - (toCents(invoice.credited) ?? 0));
}

/**
 * Refund owed with a credit note of `amount` (RG-25): what was paid above the new total,
 * `0.00` when nothing is owed.
 */
export function refundDue(
  invoice: Pick<Invoice, 'total' | 'credited' | 'paid'>,
  amount: string,
): string {
  const newTotal =
    (toCents(invoice.total) ?? 0) - (toCents(invoice.credited) ?? 0) - (toCents(amount) ?? 0);
  return fromCents(Math.max((toCents(invoice.paid) ?? 0) - newTotal, 0));
}

// --- Validators (the server stays the authority) ----------------------------------------------

function isEmpty(control: AbstractControl): boolean {
  return control.value === null || control.value === undefined || control.value === '';
}

/**
 * A positive amount with 2 decimals at most, not above `max()` (RG-23 payments: ≤ the rest
 * to pay; RG-25 credit notes: ≤ what can still be credited).
 */
export function amountValidator(
  max: () => string | null,
  messages: { format: string; zero: string; tooHigh: (max: string) => string },
  formatMax: (value: string) => string,
): ValidatorFn {
  return (control): ValidationErrors | null => {
    if (isEmpty(control)) return null;
    const cents = toCents(String(control.value));
    if (cents === null) return { amount: messages.format };
    if (cents <= 0) return { amountZero: messages.zero };
    const limit = max();
    if (limit !== null && cents > (toCents(limit) ?? 0)) {
      return { amountTooHigh: messages.tooHigh(formatMax(limit)) };
    }
    return null;
  };
}

/** RG-23: a payment is dated today at the latest. */
export function notFutureValidator(message: string, today: () => string = todayIso): ValidatorFn {
  return (control): ValidationErrors | null =>
    !isEmpty(control) && String(control.value) > today() ? { future: message } : null;
}
