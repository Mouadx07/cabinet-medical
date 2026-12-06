import { HttpTestingController } from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { MessageService } from 'primeng/api';

import { settle } from '../../core/auth/testing/auth-fakes';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { ActsListPage } from './acts-list.page';
import { AppointmentTypesListPage } from './appointment-types-list.page';
import { ClosuresListPage } from './closures-list.page';
import { DoctorsListPage } from './doctors-list.page';
import { ReimbursementRulesListPage } from './reimbursement-rules-list.page';
import { aClosure, aDoctor, aPage, aRule, aType, anAct } from './testing/settings-fixtures';

const text = fr.pages.settings;

interface ListCase {
  name: string;
  page: Type<unknown>;
  path: string;
  api: string;
  rows: unknown[];
  cell: string;
  empty: string;
}

const CASES: ListCase[] = [
  {
    name: 'EF-45 acts',
    page: ActsListPage,
    path: 'apps/settings/actes',
    api: '/api/settings/acts',
    rows: [anAct()],
    cell: '250,00',
    empty: text.acts.emptyTitle,
  },
  {
    name: 'EF-61 appointment types',
    page: AppointmentTypesListPage,
    path: 'apps/settings/types-rendez-vous',
    api: '/api/settings/appointment-types',
    rows: [aType()],
    cell: '15 min',
    empty: text.types.emptyTitle,
  },
  {
    name: 'EF-60 closures',
    page: ClosuresListPage,
    path: 'apps/settings/fermetures',
    api: '/api/settings/closures',
    rows: [aClosure()],
    cell: text.closures.wholeClinic,
    empty: text.closures.emptyTitle,
  },
  {
    name: 'D-09 doctors',
    page: DoctorsListPage,
    path: 'apps/settings/medecins',
    api: '/api/settings/doctors',
    rows: [aDoctor({ inpe: '123456789' })],
    cell: '123456789',
    empty: text.doctors.emptyTitle,
  },
  {
    name: 'EF-64 reimbursement rules',
    page: ReimbursementRulesListPage,
    path: 'apps/settings/remboursements',
    api: '/api/settings/reimbursement-rules',
    rows: [aRule()],
    cell: text.rules.verification.toVerify,
    empty: text.rules.emptyTitle,
  },
];

describe('settings lists (§9.4 states)', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  async function open(item: ListCase): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: item.path, component: item.page }]), ...shellProviders()],
    });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn('RESPONSABLE');
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/${item.path}`);
    await stable();
    return harness.routeNativeElement as HTMLElement;
  }

  async function stable(): Promise<void> {
    await settle();
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  afterEach(() => {
    backend.verify();
    document.body.querySelectorAll('.cdk-overlay-container').forEach((node) => node.remove());
    vi.restoreAllMocks();
  });

  for (const item of CASES) {
    it(`${item.name}: shows the rows`, async () => {
      const root = await open(item);
      backend.expectOne((request) => request.url === item.api).flush(aPage(item.rows));
      await stable();
      expect(root.querySelector('tbody')?.textContent).toContain(item.cell);
    });

    it(`${item.name}: empty state`, async () => {
      const root = await open(item);
      backend.expectOne((request) => request.url === item.api).flush(aPage([]));
      await stable();
      expect(root.textContent).toContain(item.empty);
    });

    it(`${item.name}: load error offers « Réessayer »`, async () => {
      const root = await open(item);
      backend
        .expectOne((request) => request.url === item.api)
        .flush({ code: 'server_error', message: 'x' }, { status: 500, statusText: 'Error' });
      await stable();
      const retry = [...root.querySelectorAll('button')].find((button) =>
        button.textContent?.includes('Réessayer'),
      );
      expect(retry).toBeDefined();
      retry?.click();
      await stable();
      backend.expectOne((request) => request.url === item.api).flush(aPage(item.rows));
      await stable();
      expect(root.querySelector('tbody')?.textContent).toContain(item.cell);
    });
  }

  it('EF-60 closure filters reach the API', async () => {
    await open(CASES[2]);
    backend.expectOne((request) => request.url === '/api/settings/closures').flush(aPage([]));
    await harness.navigateByUrl('/apps/settings/fermetures?filter=kind:holiday&filter=upcoming');
    await stable();
    const request = backend.expectOne((r) => r.url === '/api/settings/closures');
    expect(request.request.params.get('kind')).toBe('holiday');
    expect(request.request.params.get('upcoming')).toBe('true');
    request.flush(aPage([]));
    await stable();
  });
});
