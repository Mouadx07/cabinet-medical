import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';

import { fr } from '../../i18n/fr';
import { formatMoney } from '../../ui/format/format';
import { todayIso } from '../patients/patients.model';
import { PageHarness } from '../settings/testing/page-harness';
import { CashClosingPage } from './cash-closing.page';
import { aCashClosing } from './testing/billing-fixtures';

const text = fr.pages.billing.cashClosing;
const URL_ = '/api/billing/cash-closing';

describe('CashClosingPage (EF-51, D-54)', () => {
  let page: PageHarness<CashClosingPage>;

  afterEach(() => {
    document.body.querySelectorAll('.cdk-overlay-container').forEach((node) => node.remove());
    page.verify();
    vi.unstubAllGlobals();
  });

  async function open(date?: string): Promise<void> {
    page = new PageHarness(CashClosingPage, 'SECRETAIRE');
    await page.render(date ? { date } : {});
  }

  it('test_ef51_totals_per_mode_and_net_of_the_day', async () => {
    await open('2026-12-04');
    const request = page.backend.expectOne((r) => r.url === URL_);
    expect(request.request.params.get('date')).toBe('2026-12-04');
    request.flush(aCashClosing({ date: '2026-12-04' }));
    await page.done();
    const rows = [...page.root.querySelectorAll('tbody tr')].map((row) => row.textContent ?? '');
    expect(rows).toHaveLength(4);
    expect(rows[0]).toContain('Espèces');
    expect(rows[0]).toContain(formatMoney('250.00'));
    expect(page.text('[data-testid="closing-paid"]')).toBe(formatMoney('500.00'));
    expect(page.text('[data-testid="closing-refunded"]')).toBe(formatMoney('50.00'));
    expect(page.text('[data-testid="closing-net"]')).toBe(formatMoney('450.00'));
  });

  it('test_ef51_a_day_without_payment_shows_the_empty_state', async () => {
    await open();
    const request = page.backend.expectOne((r) => r.url === URL_);
    expect(request.request.params.get('date')).toBe(todayIso());
    request.flush(
      aCashClosing({
        modes: [],
        payment_count: 0,
        total_paid: '0.00',
        total_refunded: '0.00',
        net: '0.00',
      }),
    );
    await page.done();
    expect(page.root.textContent).toContain(text.empty(todayIso().split('-').reverse().join('/')));
    expect(page.root.querySelector('[data-testid="closing-totals"]')).toBeNull();
  });

  it('test_ef51_future_day_is_refused_and_a_past_day_is_put_in_the_url', async () => {
    await open();
    page.backend.expectOne((r) => r.url === URL_).flush(aCashClosing());
    await page.done();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    page.type('[data-testid="closing-date"]', '2999-01-01');
    await page.click('[data-testid="closing-show"]');
    expect(page.text('#closing-date-error')).toBe(text.dateFuture);
    expect(navigate).not.toHaveBeenCalled();
    page.type('[data-testid="closing-date"]', '2026-11-30');
    await page.click('[data-testid="closing-show"]');
    expect(navigate).toHaveBeenCalledWith(['/apps/billing/cloture'], {
      queryParams: { date: '2026-11-30' },
    });
  });

  it('test_ef51_pdf_export_of_the_day', async () => {
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }),
    );
    await open('2026-12-04');
    page.backend.expectOne((r) => r.url === URL_).flush(aCashClosing());
    await page.done();
    await page.click('[data-testid="closing-export"]');
    const pdf = page.backend.expectOne((r) => r.url === `${URL_}/pdf`);
    expect(pdf.request.params.get('date')).toBe('2026-12-04');
    pdf.flush(new Blob(['%PDF'], { type: 'application/pdf' }));
    await page.done();
    expect(document.querySelector('[data-testid="pdf-frame"]')).not.toBeNull();
  });

  it('test_s9_4_load_error_offers_retry', async () => {
    await open();
    page.backend
      .expectOne((r) => r.url === URL_)
      .flush({ code: 'x', message: 'x', fields: {} }, { status: 500, statusText: 'Error' });
    await page.done();
    expect(page.root.textContent).toContain(text.loadError);
    await page.click('[data-testid="retry"]');
    page.backend.expectOne((r) => r.url === URL_).flush(aCashClosing());
    await page.done();
    expect(page.root.textContent).not.toContain(text.loadError);
  });
});
