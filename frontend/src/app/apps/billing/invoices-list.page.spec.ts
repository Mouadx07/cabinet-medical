import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { MessageService } from 'primeng/api';

import { RoleEnum } from '../../core/api/models/role-enum';
import { settle } from '../../core/auth/testing/auth-fakes';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { formatMoney } from '../../ui/format/format';
import { InvoicesListPage } from './invoices-list.page';
import { aSummary, anInvoice, anIssuedInvoice } from './testing/billing-fixtures';

const text = fr.pages.billing;
const PATIENT = '11111111-2222-3333-4444-555555555555';

describe('InvoicesListPage (EF-46, EF-50)', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  async function setup(role: RoleEnum = 'SECRETAIRE'): Promise<void> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [{ path: 'apps/billing', component: InvoicesListPage }],
          withComponentInputBinding(),
        ),
        ...shellProviders(),
      ],
    });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn(role);
  }

  afterEach(() => {
    backend.verify();
    vi.restoreAllMocks();
  });

  async function stable(): Promise<void> {
    await settle();
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  async function open(url = '/apps/billing'): Promise<HTMLElement> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await stable();
    return harness.routeNativeElement as HTMLElement;
  }

  function list(): TestRequest {
    return backend.expectOne((request) => request.url === '/api/invoices');
  }

  function summary(): TestRequest {
    return backend.expectOne((request) => request.url === '/api/invoices/summary');
  }

  it('test_ef46_list_is_grouped_by_status_with_server_totals', async () => {
    await setup();
    const root = await open();
    const page = list();
    expect(page.request.params.get('page')).toBe('1');
    const sums = summary();
    expect(sums.request.params.has('page')).toBe(false);
    page.flush({
      count: 3,
      results: [
        anIssuedInvoice({ id: 'a', status: 'paid', remaining: '0.00', paid: '200.00' }),
        anInvoice({ id: 'b' }),
        anIssuedInvoice({ id: 'c' }),
      ],
    });
    sums.flush(
      aSummary([
        { status: 'draft', count: 1, total: '200.00', remaining: '200.00' },
        { status: 'issued', count: 30, total: '6000.00', remaining: '5800.00' },
        { status: 'paid', count: 1, total: '200.00', remaining: '0.00' },
      ]),
    );
    await stable();
    const groups = [...root.querySelectorAll('[data-testid="group-row"]')].map(
      (row) => row.textContent ?? '',
    );
    expect(groups).toHaveLength(3);
    expect(groups[0]).toContain('Brouillon');
    expect(groups[1]).toContain('Émise');
    expect(groups[1]).toContain(formatMoney('6000.00'));
    expect(groups[1]).toContain(formatMoney('5800.00'));
    expect(groups[2]).toContain('Payée');
    expect(root.textContent).toContain(text.count(3));
    // The secretary creates invoices (billing.manage).
    expect(root.textContent).toContain(text.newInvoice);
  });

  it('test_ef50_patient_filter_shows_the_balance_and_can_be_cleared', async () => {
    await setup();
    const root = await open(`/apps/billing?patient=${PATIENT}`);
    const page = list();
    expect(page.request.params.get('patient')).toBe(PATIENT);
    page.flush({ count: 0, results: [] });
    const sums = summary();
    expect(sums.request.params.get('patient')).toBe(PATIENT);
    sums.flush([]);
    backend.expectOne(`/api/billing/patients/${PATIENT}`).flush({
      patient: {
        id: PATIENT,
        file_number: 'P-2026-00012',
        first_name: 'Youssef',
        last_name: 'Amrani',
      },
      balance_due: '150.00',
      invoice_count: 2,
      total_invoiced: '400.00',
      total_paid: '250.00',
    });
    await stable();
    expect(root.querySelector('[data-testid="patient-filter"]')?.textContent).toContain(
      text.patientFilter('Youssef Amrani'),
    );
    expect(root.querySelector('[data-testid="patient-balance"]')?.textContent).toContain(
      text.patientBalance(formatMoney('150.00')),
    );
    expect(root.querySelector('[data-testid="clear-patient"]')).not.toBeNull();
    // Filtered and empty: no « Créer » call to action.
    expect(root.textContent).toContain(text.emptyFilteredTitle);
  });

  it('test_ef46_empty_list_invites_to_create_an_invoice', async () => {
    await setup();
    const root = await open();
    list().flush({ count: 0, results: [] });
    summary().flush([]);
    await stable();
    expect(root.textContent).toContain(text.emptyTitle);
    expect(root.textContent).toContain(text.emptyAction);
  });

  it('test_s9_4_load_error_offers_retry', async () => {
    await setup();
    const root = await open();
    list().flush(
      { code: 'server_error', message: 'x', fields: {} },
      { status: 500, statusText: 'Error' },
    );
    backend.match((request) => request.url === '/api/invoices/summary');
    await stable();
    expect(root.textContent).toContain(text.loadError);
    (root.querySelector('[data-testid="retry"]') as HTMLButtonElement).click();
    await stable();
    list().flush({ count: 1, results: [anInvoice()] });
    summary().flush(
      aSummary([{ status: 'draft', count: 1, total: '200.00', remaining: '200.00' }]),
    );
    await stable();
    expect(root.textContent).not.toContain(text.loadError);
    expect(root.textContent).toContain('Youssef Amrani');
  });

  it('test_s3_2_responsable_reads_invoices_without_creating', async () => {
    await setup('RESPONSABLE');
    const root = await open();
    list().flush({ count: 0, results: [] });
    summary().flush([]);
    await stable();
    expect(root.textContent).not.toContain(text.newInvoice);
    expect(root.textContent).not.toContain(text.emptyAction);
  });
});
