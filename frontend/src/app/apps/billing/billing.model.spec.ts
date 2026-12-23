import { FormControl } from '@angular/forms';

import { RoleEnum } from '../../core/api/models/role-enum';
import { fr } from '../../i18n/fr';
import { formatMoney } from '../../ui/format/format';
import {
  amountValidator,
  canIssueCreditNote,
  canManageBilling,
  creditable,
  draftPreview,
  fromCents,
  invoiceGroups,
  invoiceName,
  invoicesListParams,
  notFutureValidator,
  refundDue,
  statusSteps,
  toApiMoney,
  toCents,
} from './billing.model';
import { anInvoice, anIssuedInvoice, aSummary } from './testing/billing-fixtures';

const text = fr.pages.billing;
const MESSAGES = { format: 'format', zero: 'zero', tooHigh: (max: string) => `max ${max}` };

describe('billing.model', () => {
  it('test_rg20_amounts_are_exact_centimes', () => {
    expect(toCents('12,5')).toBe(1250);
    expect(toCents('0.05')).toBe(5);
    expect(toCents('-3')).toBeNull();
    expect(toCents('1.234')).toBeNull();
    expect(fromCents(123456)).toBe('1234.56');
    expect(toApiMoney('99,9')).toBe('99.90');
  });

  it('test_rg20_preview_totals_amount_and_percent_discount', () => {
    const lines = [
      { unitPrice: '200.00', quantity: 1 },
      { unitPrice: '150.00', quantity: 2 },
    ];
    expect(draftPreview(lines, 'amount', '50')).toEqual({
      subtotal: '500.00',
      discount: '50.00',
      total: '450.00',
      discountTooHigh: false,
    });
    // 12,5 % of 333,33 = 41,66625 → 41,67 (half up, as the server).
    expect(draftPreview([{ unitPrice: '333.33', quantity: 1 }], 'percent', '12,5')).toEqual({
      subtotal: '333.33',
      discount: '41.67',
      total: '291.66',
      discountTooHigh: false,
    });
    // A line without act yet counts for nothing.
    expect(draftPreview([{ unitPrice: null, quantity: 1 }], 'amount', '0').total).toBe('0.00');
  });

  it('test_rg20_discount_above_subtotal_is_flagged', () => {
    const preview = draftPreview([{ unitPrice: '100.00', quantity: 1 }], 'amount', '100,01');
    expect(preview.discountTooHigh).toBe(true);
    expect(preview.total).toBe('0.00');
    expect(draftPreview([{ unitPrice: '100.00', quantity: 1 }], 'amount', '100').total).toBe(
      '0.00',
    );
  });

  it('test_rg23_payment_amount_and_date_validators', () => {
    const control = new FormControl('', [amountValidator(() => '150.00', MESSAGES, formatMoney)]);
    control.setValue('150');
    expect(control.errors).toBeNull();
    control.setValue('150,01');
    expect(control.errors).toEqual({ amountTooHigh: `max ${formatMoney('150.00')}` });
    control.setValue('0');
    expect(control.errors).toEqual({ amountZero: 'zero' });
    control.setValue('12,345');
    expect(control.errors).toEqual({ amount: 'format' });

    const date = new FormControl(
      '',
      notFutureValidator('futur', () => '2026-12-05'),
    );
    date.setValue('2026-12-05');
    expect(date.errors).toBeNull();
    date.setValue('2026-12-06');
    expect(date.errors).toEqual({ future: 'futur' });
  });

  it('test_rg25_refund_due_when_paid_exceeds_new_total', () => {
    const invoice = anIssuedInvoice({ total: '200.00', credited: '0.00', paid: '150.00' });
    expect(creditable(invoice)).toBe('200.00');
    expect(refundDue(invoice, '30.00')).toBe('0.00'); // new total 170 ≥ 150 paid
    expect(refundDue(invoice, '80.00')).toBe('30.00'); // new total 120 < 150 paid
    expect(refundDue(invoice, '200.00')).toBe('150.00');
    expect(creditable({ total: '200.00', credited: '80.00' })).toBe('120.00');
  });

  it('test_rg24_status_bar_steps', () => {
    expect(statusSteps('partially_paid').map((step) => step.label)).toEqual([
      'Brouillon',
      'Émise',
      'Partiellement payée',
      'Payée',
    ]);
    expect(statusSteps('cancelled').map((step) => step.value)).toEqual([
      'draft',
      'issued',
      'cancelled',
    ]);
  });

  it('test_ef46_groups_use_server_counts_and_sums', () => {
    const rows = [
      anIssuedInvoice({ id: 'a', status: 'paid' }),
      anInvoice({ id: 'b' }),
      anIssuedInvoice({ id: 'c' }),
      anIssuedInvoice({ id: 'd', status: 'paid' }),
    ];
    const groups = invoiceGroups(
      rows,
      aSummary([
        { status: 'draft', count: 1, total: '200.00', remaining: '200.00' },
        { status: 'issued', count: 40, total: '8000.00', remaining: '7600.00' },
        { status: 'paid', count: 2, total: '400.00', remaining: '0.00' },
      ]),
    );
    // Workflow order, not page order.
    expect(groups.map((group) => [group.key, group.label, group.count])).toEqual([
      ['draft', 'Brouillon', 1],
      ['issued', 'Émise', 40],
      ['paid', 'Payée', 2],
    ]);
    expect(groups[1].rows.map((row) => row.id)).toEqual(['c']);
    expect(groups[1].aggregates).toEqual({ total: '8000.00', remaining: '7600.00' });
    // No summary (yet): counts of the page, sums left to the kit.
    expect(invoiceGroups(rows, null)[2]).toMatchObject({ key: 'paid', count: 2 });
  });

  it('test_ef50_list_params_with_patient', () => {
    expect(
      invoicesListParams(
        {
          filters: ['status:issued', 'status:partially_paid', 'period:month'],
          search: [],
          page: 2,
        },
        'p-1',
        '2026-12-05',
      ),
    ).toEqual({
      page: 2,
      status: ['issued', 'partially_paid'],
      issued_from: '2026-12-01',
      issued_to: '2026-12-05',
      patient: 'p-1',
    });
    expect(
      invoicesListParams(
        { filters: ['period:today', 'archived'], search: [' FAC-2026 '], page: 1 },
        null,
        '2026-12-05',
      ),
    ).toEqual({
      page: 1,
      issued_from: '2026-12-05',
      issued_to: '2026-12-05',
      archived: 'true',
      number: 'FAC-2026',
    });
  });

  it('test_s3_2_billing_buttons_follow_the_matrix', () => {
    expect(
      ['MEDECIN', 'SECRETAIRE', 'RESPONSABLE', 'ADMIN'].map((role) =>
        canManageBilling([role as RoleEnum]),
      ),
    ).toEqual([true, true, false, false]);
    expect(
      ['MEDECIN', 'SECRETAIRE', 'RESPONSABLE', 'ADMIN'].map((role) =>
        canIssueCreditNote([role as RoleEnum]),
      ),
    ).toEqual([true, false, true, false]);
    // D-69: the union of the roles held.
    expect(canIssueCreditNote(['SECRETAIRE', 'RESPONSABLE'])).toBe(true);
    expect(canManageBilling(['SECRETAIRE', 'RESPONSABLE'])).toBe(true);
  });

  it('names a draft by its patient and an issued invoice by its number', () => {
    expect(invoiceName(anInvoice())).toBe(text.invoiceName(null, 'Youssef Amrani'));
    expect(invoiceName(anIssuedInvoice())).toBe('Facture FAC-2026-00012');
  });
});
