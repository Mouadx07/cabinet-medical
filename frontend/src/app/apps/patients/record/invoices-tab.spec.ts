import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { settle } from '../../../core/auth/testing/auth-fakes';
import { fr } from '../../../i18n/fr';
import { shellProviders, signIn } from '../../../shell/testing/shell-testing';
import { formatMoney } from '../../../ui/format/format';
import { anInvoice, anIssuedInvoice } from '../../billing/testing/billing-fixtures';
import { InvoicesTab } from './invoices-tab';

const text = fr.pages.billing.patientTab;
const BALANCE = {
  patient: { id: 'p-1', file_number: 'P-2026-00012', first_name: 'Youssef', last_name: 'Amrani' },
  balance_due: '80.00',
  invoice_count: 2,
  total_invoiced: '400.00',
  total_paid: '320.00',
};

describe('InvoicesTab (EF-50, D-50, D-54)', () => {
  let fixture: ComponentFixture<InvoicesTab>;
  let backend: HttpTestingController;
  let root: HTMLElement;

  async function render(canCreate = true): Promise<void> {
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...shellProviders()] });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn('SECRETAIRE');
    fixture = TestBed.createComponent(InvoicesTab);
    fixture.componentRef.setInput('patientId', 'p-1');
    fixture.componentRef.setInput('canCreate', canCreate);
    root = fixture.nativeElement as HTMLElement;
    await done();
  }

  async function done(): Promise<void> {
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  afterEach(() => {
    backend.verify();
    vi.restoreAllMocks();
  });

  it('test_ef50_balance_and_every_invoice_of_the_patient', async () => {
    await render();
    const list = backend.expectOne((request) => request.url === '/api/invoices');
    expect(list.request.params.get('patient')).toBe('p-1');
    list.flush({
      count: 2,
      next: null,
      results: [
        anIssuedInvoice({ status: 'partially_paid', paid: '120.00', remaining: '80.00' }),
        anInvoice({ id: 'bbbbbbbb-0000-4000-8000-000000000002' }),
      ],
    });
    backend.expectOne('/api/billing/patients/p-1').flush(BALANCE);
    await done();
    const due = root.querySelector('[data-testid="balance-due"]');
    expect(due?.textContent?.trim()).toBe(formatMoney('80.00'));
    expect(due?.className).toContain('text-danger');
    expect(root.querySelector('[data-testid="balance-invoiced"]')?.textContent).toContain(
      formatMoney('400.00'),
    );
    const rows = [...root.querySelectorAll('tbody tr')].map((row) => row.textContent ?? '');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('FAC-2026-00012');
    expect(rows[0]).toContain('Partiellement payée');
    expect(rows[1]).toContain('Brouillon');
    const create = root.querySelector<HTMLAnchorElement>('[data-testid="patient-new-invoice"]');
    expect(create?.getAttribute('href')).toBe('/apps/billing/nouvelle?patient=p-1');
  });

  it('test_ef50_empty_and_balance_error_states', async () => {
    await render(false);
    backend
      .expectOne((request) => request.url === '/api/invoices')
      .flush({ count: 0, next: null, results: [] });
    backend
      .expectOne('/api/billing/patients/p-1')
      .flush({ code: 'x', message: 'x', fields: {} }, { status: 500, statusText: 'Error' });
    await done();
    expect(root.textContent).toContain(text.emptyTitle);
    expect(root.querySelector('[data-testid="balance-error"]')?.textContent).toContain(
      text.balanceError,
    );
    expect(root.querySelector('[data-testid="patient-new-invoice"]')).toBeNull();
  });
});
