import { RoleEnum } from '../../core/api/models/role-enum';
import { Invoice } from '../../core/api/models/invoice';
import { fr } from '../../i18n/fr';
import { formatMoney } from '../../ui/format/format';
import { todayIso } from '../patients/patients.model';
import { aPatient } from '../patients/testing/patients-fixtures';
import { PageHarness } from '../settings/testing/page-harness';
import { InvoiceFormPage } from './invoice-form.page';
import {
  ACTS,
  aPayment,
  aSimulation,
  anInvoice,
  anIssuedInvoice,
} from './testing/billing-fixtures';

const text = fr.pages.billing;
const PATIENT = '11111111-2222-3333-4444-555555555555';
const ID = anInvoice().id;
const ONE = `/api/invoices/${ID}`;
const SIMULATION = `${ONE}/amo-simulation`;

describe('InvoiceFormPage (EF-46 → EF-49, RG-20 → RG-26)', () => {
  let page: PageHarness<InvoiceFormPage>;

  afterEach(() => {
    document.body.querySelectorAll('.cdk-overlay-container').forEach((node) => node.remove());
    // The AMO panel (EF-64) loads its simulation for every saved invoice with lines: tests
    // that do not look at it answer it here.
    page.backend.match(SIMULATION).forEach((request) => request.flush(aSimulation()));
    page.verify();
    vi.unstubAllGlobals();
  });

  function flushActs(): void {
    page.backend
      .expectOne((request) => request.url === '/api/billing/acts')
      .flush({ count: ACTS.length, next: null, results: ACTS });
  }

  async function open(invoice: Invoice, role: RoleEnum = 'SECRETAIRE'): Promise<void> {
    page = new PageHarness(InvoiceFormPage, role);
    await page.render({ id: invoice.id });
    page.backend.expectOne({ method: 'GET', url: ONE }).flush(invoice);
    await page.done();
    if (invoice.status === 'draft' && role !== 'RESPONSABLE') flushActs();
    await page.done();
  }

  function el<T extends HTMLElement = HTMLElement>(testId: string): T {
    const element = document.querySelector<T>(`[data-testid="${testId}"]`);
    if (!element) throw new Error(`Élément introuvable : ${testId}`);
    return element;
  }

  function has(testId: string): boolean {
    return document.querySelector(`[data-testid="${testId}"]`) !== null;
  }

  async function click(testId: string): Promise<void> {
    el(testId).click();
    await page.done();
  }

  async function fill(testId: string, value: string): Promise<void> {
    const input = el<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(testId);
    input.value = value;
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input'));
    input.dispatchEvent(new Event('blur'));
    await page.done();
  }

  it('test_ef46_rg20_new_draft_sends_lines_and_discount_but_no_totals', async () => {
    page = new PageHarness(InvoiceFormPage, 'SECRETAIRE');
    await page.render({ id: 'nouvelle', patient: PATIENT });
    page.backend
      .expectOne(`/api/patients/${PATIENT}`)
      .flush(aPatient({ id: PATIENT, file_number: 'P-2026-00012' }));
    flushActs();
    await page.done();
    expect(page.text('[data-testid="invoice-heading"]')).toBe(
      text.invoiceName(null, 'Youssef Amrani'),
    );
    await click('line-add');
    await fill('line-act', 'act-ecg');
    await fill('line-quantity', '2');
    await fill('discount-type', 'percent');
    await fill('discount-value', '10');
    // Preview (RG-20): 2 × 150,00 = 300,00 − 10 % = 270,00.
    expect(el('total-subtotal').textContent?.trim()).toBe(formatMoney('300.00'));
    expect(el('total-discount').textContent?.trim()).toBe(formatMoney('30.00'));
    expect(el('total-total').textContent?.trim()).toBe(formatMoney('270.00'));
    await page.save();
    const request = page.backend.expectOne({ method: 'POST', url: '/api/invoices' });
    expect(request.request.body).toEqual({
      patient: PATIENT,
      lines: [{ act: 'act-ecg', quantity: 2 }],
      discount_type: 'percent',
      discount_value: '10.00',
    });
    request.flush(anInvoice());
    await page.done();
    expect(page.success).toHaveBeenCalledWith(
      text.form.created(text.invoiceName(null, 'Youssef Amrani')),
    );
    expect(page.navigate).toHaveBeenCalledWith(`/apps/billing/${ID}`, { replaceUrl: true });
  });

  it('test_ef46_new_invoice_requires_a_patient', async () => {
    page = new PageHarness(InvoiceFormPage, 'SECRETAIRE');
    await page.render({ id: 'nouvelle' });
    flushActs();
    await page.done();
    await page.save();
    page.backend.expectNone('/api/invoices');
    expect(page.text('#invoice-patient-error')).toBe(text.form.patientRequired);
  });

  it('test_rg20_discount_above_subtotal_blocks_the_save', async () => {
    await open(anInvoice());
    await fill('discount-value', '250');
    await page.save();
    page.backend.expectNone({ method: 'PATCH', url: ONE });
    expect(page.text('#invoice-discount-value-error')).toBe(text.form.discountTooHigh);
  });

  it('test_rg26_draft_saved_with_version_and_stale_version_opens_the_dialog', async () => {
    await open(anInvoice());
    await fill('line-quantity', '3');
    await page.save();
    const request = page.backend.expectOne({ method: 'PATCH', url: ONE });
    expect(request.request.body).toEqual({
      lines: [{ act: 'act-c', quantity: 3 }],
      discount_type: 'amount',
      discount_value: '0.00',
      version: 1,
    });
    request.flush(
      {
        code: 'stale_version',
        message: 'Modifiée entre-temps.',
        fields: {},
        modified_by: 'Hind Alaoui',
        modified_at: '2026-12-05T10:00:00Z',
      },
      { status: 409, statusText: 'Conflict' },
    );
    await page.done();
    expect(has('stale-dialog')).toBe(true);
  });

  it('test_rg21_rg22_issue_is_confirmed_then_the_invoice_is_read_only', async () => {
    await open(anInvoice());
    await click('invoice-issue');
    expect(el('action-body').textContent).toContain(
      text.actions.issueBody('Youssef Amrani', formatMoney('200.00')),
    );
    await click('action-confirm');
    const request = page.backend.expectOne({ method: 'POST', url: `${ONE}/issue` });
    expect(request.request.body).toEqual({ version: 1 });
    request.flush(anIssuedInvoice());
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.actions.issued('FAC-2026-00012'));
    expect(has('form-save')).toBe(false);
    expect(has('line-add')).toBe(false);
    expect(el('invoice-banner').textContent?.trim()).toBe(text.form.readOnly);
    expect(el('invoice-heading').textContent?.trim()).toBe('Facture FAC-2026-00012');
  });

  it('test_rg27_draft_is_archived_after_confirmation', async () => {
    await open(anInvoice());
    await click('invoice-archive');
    await click('action-confirm');
    page.backend
      .expectOne({ method: 'POST', url: `${ONE}/archive` })
      .flush(anInvoice({ is_archived: true, version: 2 }));
    await page.done();
    expect(page.success).toHaveBeenCalledWith(text.actions.archived('Youssef Amrani'));
    expect(page.navigate).toHaveBeenCalledWith('/apps/billing');
  });

  it('test_ef48_rg23_partial_payment_updates_the_status', async () => {
    await open(anIssuedInvoice());
    await click('invoice-pay');
    expect(el<HTMLInputElement>('payment-amount').value).toBe('200,00');
    expect(el<HTMLInputElement>('payment-date').value).toBe(todayIso());
    await fill('payment-amount', '250');
    await click('payment-submit');
    page.backend.expectNone(`${ONE}/payments`);
    expect(el('payment-form').textContent).toContain(
      text.paymentDialog.amountTooHigh(formatMoney('200.00')),
    );
    await fill('payment-amount', '120');
    await fill('payment-mode', 'card');
    await click('payment-submit');
    const request = page.backend.expectOne({ method: 'POST', url: `${ONE}/payments` });
    expect(request.request.body).toEqual({
      amount: '120.00',
      mode: 'card',
      paid_on: todayIso(),
      reference: '',
    });
    request.flush(
      anIssuedInvoice({
        status: 'partially_paid',
        status_label: 'Partiellement payée',
        paid: '120.00',
        remaining: '80.00',
        payments: [aPayment({ mode: 'card' })],
        version: 3,
      }),
    );
    await page.done();
    expect(page.success).toHaveBeenCalledWith(
      text.paymentDialog.done(formatMoney('120.00'), 'FAC-2026-00012'),
    );
    expect(has('payment-form')).toBe(false);
    expect(el('total-remaining').textContent?.trim()).toBe(formatMoney('80.00'));
    expect(el('payments').textContent).toContain('Carte');
    expect(
      document.querySelector('[data-value="partially_paid"] [aria-current="step"]'),
    ).not.toBeNull();
  });

  it('test_rg23_future_payment_date_is_refused_by_the_server_under_its_field', async () => {
    await open(anIssuedInvoice());
    await click('invoice-pay');
    await click('payment-submit');
    page.backend.expectOne({ method: 'POST', url: `${ONE}/payments` }).flush(
      {
        code: 'future_date',
        message: 'Date future.',
        fields: { paid_on: ['La date du paiement ne peut pas être dans le futur.'] },
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await page.done();
    expect(el('payment-form').textContent).toContain(
      'La date du paiement ne peut pas être dans le futur.',
    );
  });

  it('test_ef48_receipt_pdf_of_a_payment', async () => {
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }),
    );
    await open(anIssuedInvoice({ payments: [aPayment()], paid: '120.00', remaining: '80.00' }));
    await click('row-action');
    page.backend
      .expectOne('/api/payments/pay-1/receipt')
      .flush(new Blob(['%PDF'], { type: 'application/pdf' }));
    await page.done();
    expect(has('pdf-frame')).toBe(true);
  });

  it('test_ef49_rg25_credit_note_needs_a_reason_and_the_refund_mode', async () => {
    await open(
      anIssuedInvoice({
        status: 'partially_paid',
        paid: '150.00',
        remaining: '50.00',
        payments: [aPayment({ amount: '150.00' })],
      }),
      'MEDECIN',
    );
    await click('invoice-credit');
    await click('credit-scope-partial');
    await fill('credit-amount', '80');
    await click('credit-next');
    expect(el('credit-step').textContent).toContain(text.creditDialog.stepLabel(1));
    expect(el<HTMLTextAreaElement>('credit-reason').getAttribute('aria-invalid')).toBe('true');
    await fill('credit-reason', 'Erreur de tarif');
    await click('credit-next');
    expect(el('credit-recap').textContent).toContain(
      text.creditDialog.recap(formatMoney('80.00'), 'FAC-2026-00012'),
    );
    // 200 − 80 = 120 < 150 paid: 30,00 are refunded (RG-25).
    expect(el('credit-refund').textContent).toContain(
      text.creditDialog.refundNeeded(formatMoney('30.00')),
    );
    await click('credit-submit');
    page.backend.expectNone(`${ONE}/credit-notes`);
    expect(el('credit-form').textContent).toContain(text.creditDialog.refundModeRequired);
    await fill('credit-refund-mode', 'cash');
    await click('credit-submit');
    const request = page.backend.expectOne({ method: 'POST', url: `${ONE}/credit-notes` });
    expect(request.request.body).toEqual({
      amount: '80.00',
      reason: 'Erreur de tarif',
      refund_mode: 'cash',
    });
    request.flush(
      anIssuedInvoice({
        status: 'paid',
        credited: '80.00',
        paid: '120.00',
        remaining: '0.00',
        credit_notes: [
          {
            id: 'cn-1',
            number: 'AV-2026-00001',
            amount: '80.00',
            reason: 'Erreur de tarif',
            issued_at: '2026-12-05T11:00:00Z',
            created_by: 'u-1',
            refund: { amount: '30.00', mode: 'cash' },
          },
        ],
      }),
    );
    await page.done();
    expect(page.success).toHaveBeenCalledWith(
      text.creditDialog.done(formatMoney('80.00'), 'FAC-2026-00012'),
    );
    expect(el('credit-notes').textContent).toContain('AV-2026-00001');
  });

  it('test_s3_2_secretary_cannot_issue_a_credit_note', async () => {
    await open(anIssuedInvoice());
    expect(has('invoice-pay')).toBe(true);
    expect(has('invoice-credit')).toBe(false);
    expect(has('invoice-print')).toBe(true);
  });

  it('test_d10_patient_is_a_link_for_roles_with_the_patients_app', async () => {
    await open(anIssuedInvoice());
    expect(el('invoice-patient').tagName).toBe('A');
    expect(el('invoice-patient').getAttribute('href')).toMatch(/^\/apps\/patients\//);
  });

  it('test_d10_patient_is_plain_text_for_the_responsable', async () => {
    await open(anIssuedInvoice(), 'RESPONSABLE');
    // The Responsable has no Patients app (D-10): plain text, never a link to the 403 page.
    expect(el('invoice-patient').tagName).toBe('SPAN');
    expect(el('invoice-patient').textContent?.trim()).not.toBe('');
  });

  it('test_s3_2_responsable_reads_and_credits_only', async () => {
    await open(anIssuedInvoice(), 'RESPONSABLE');
    expect(page.root.querySelector('nav a')?.textContent?.trim()).toBe(fr.apps.billing);
    expect(has('invoice-pay')).toBe(false);
    expect(has('invoice-credit')).toBe(true);
    expect(has('form-save')).toBe(false);
  });

  // --- AMO simulation and care sheet (EF-64, EF-65, D-60) ---------------------------------

  it('test_ef64_simulation_panel_shows_reimbursed_and_patient_parts', async () => {
    await open(anInvoice());
    page.backend.expectOne(SIMULATION).flush(aSimulation());
    await page.done();
    expect(el('amo-coverage').textContent).toContain('123456789');
    expect(el('amo-reimbursed').textContent?.trim()).toBe(formatMoney('56.00'));
    expect(el('amo-patient-part').textContent?.trim()).toBe(formatMoney('144.00'));
    expect(el('amo-panel').textContent).toContain('70 %');
    expect(el('amo-notice').textContent?.trim()).toBe(text.amo.toVerify);
    expect(has('care-sheet')).toBe(false); // a draft has no care sheet
  });

  it('test_ef64_missing_rule_and_no_coverage_notices', async () => {
    await open(anInvoice());
    const missing = aSimulation({ to_verify: false, reimbursed: '0.00', patient_part: '200.00' });
    missing.lines = [
      { ...missing.lines[0], base: null, rate: null, reimbursed: '0.00', rule_missing: true },
    ];
    page.backend.expectOne(SIMULATION).flush(missing);
    await page.done();
    expect(el('amo-notice').textContent?.trim()).toBe(text.amo.missingRule);
    expect(el('amo-panel').textContent).toContain(text.amo.noRule);
  });

  it('test_ef64_simulation_load_error_offers_retry', async () => {
    await open(anInvoice());
    page.backend
      .expectOne(SIMULATION)
      .flush({ code: 'server_error', message: 'x' }, { status: 500, statusText: 'Error' });
    await page.done();
    expect(el('amo-panel').textContent).toContain(text.amo.loadError);
    const retry = [...el('amo-panel').querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Réessayer'),
    );
    retry?.click();
    await page.done();
    page.backend.expectOne(SIMULATION).flush(aSimulation());
    await page.done();
    expect(el('amo-patient-part').textContent?.trim()).toBe(formatMoney('144.00'));
  });

  it('test_ef64_simulation_hidden_for_responsable', async () => {
    await open(anIssuedInvoice(), 'RESPONSABLE');
    page.backend.expectNone(SIMULATION);
    expect(has('amo-panel')).toBe(false);
    expect(has('care-sheet')).toBe(false);
  });

  it('test_ef65_uncovered_patient_has_no_care_sheet', async () => {
    await open(anIssuedInvoice());
    page.backend.expectOne(SIMULATION).flush(
      aSimulation({
        organism: 'NONE',
        organism_label: 'Aucune couverture',
        registration_number: '',
        to_verify: false,
        reimbursed: '0.00',
        patient_part: '200.00',
      }),
    );
    await page.done();
    expect(el('amo-notice').textContent?.trim()).toBe(text.amo.noCoverage);
    expect(has('care-sheet')).toBe(false);
  });

  it('test_ef65_care_sheet_pdf_of_an_issued_invoice', async () => {
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }),
    );
    await open(anIssuedInvoice());
    page.backend.expectOne(SIMULATION).flush(aSimulation());
    await page.done();
    expect(el('care-sheet').textContent?.trim()).toBe(text.actions.careSheet);
    await click('care-sheet');
    page.backend
      .expectOne(`${ONE}/care-sheet`)
      .flush(new Blob(['%PDF'], { type: 'application/pdf' }));
    await page.done();
    expect(has('pdf-frame')).toBe(true);
  });

  it('test_ef65_cancelled_invoice_has_no_care_sheet', async () => {
    await open(anIssuedInvoice({ status: 'cancelled', status_label: 'Annulée' }));
    page.backend.expectOne(SIMULATION).flush(aSimulation());
    await page.done();
    expect(has('care-sheet')).toBe(false);
  });

  it('test_s3_2_responsable_sees_a_draft_read_only', async () => {
    await open(anInvoice(), 'RESPONSABLE');
    expect(has('form-save')).toBe(false);
    expect(has('invoice-issue')).toBe(false);
    expect(el('invoice-banner').textContent?.trim()).toBe(text.form.readOnlyRole);
  });
});
