import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { Prescription } from '../../core/api/models/prescription';
import { PrescriptionLine } from '../../core/api/models/prescription-line';
import { settle } from '../../core/auth/testing/auth-fakes';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { PrescriptionsListPage } from './prescriptions-list.page';
import { prescriptionsListParams } from './prescriptions-list.model';

const text = fr.pages.prescriptions.list;
const ME = 'user-medecin';
const STATE = { filters: [] as string[], search: [] as string[], page: 1 };

function aLine(position: number): PrescriptionLine {
  return {
    id: `l-${position}`,
    position,
    medication: null,
    medication_name: '',
    label: 'Paracétamol 1 g',
    dosage: '',
    form: '',
    posology: '1 comprimé 3 fois par jour',
    duration_days: 5,
    quantity: 1,
    display_name: 'Paracétamol 1 g',
    override_justification: '',
  };
}

function aPrescription(overrides: Partial<Prescription> = {}): Prescription {
  return {
    id: 'o-1',
    consultation: 'c-1',
    patient: 'p-1',
    patient_detail: {
      id: 'p-1',
      file_number: 'P-2026-00012',
      first_name: 'Youssef',
      last_name: 'Amrani',
    },
    doctor: ME,
    doctor_name: 'Dr Karim Benali',
    status: 'draft',
    number: null,
    validated_at: null,
    cancelled_at: null,
    cancel_reason: '',
    renewed_from: null,
    lines: [],
    allergy_alerts: [],
    created_at: '2026-12-04T09:00:00Z',
    updated_at: '2026-12-04T09:00:00Z',
    version: 1,
    ...overrides,
  };
}

describe('prescriptionsListParams (M-07, EF-15)', () => {
  it('test_m07_status_mine_period_and_search', () => {
    expect(
      prescriptionsListParams(
        { filters: ['status:cancelled', 'mine', 'period:today'], search: ['benn'], page: 3 },
        ME,
        '2026-12-06',
      ),
    ).toEqual({
      page: 3,
      status: 'cancelled',
      doctor: ME,
      date_from: '2026-12-06',
      date_to: '2026-12-06',
      search: 'benn',
    });
    expect(prescriptionsListParams(STATE, ME)).toEqual({ page: 1 });
  });
});

describe('PrescriptionsListPage (M-07, RG-17, RG-30)', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [{ path: 'apps/prescriptions', component: PrescriptionsListPage }],
          withComponentInputBinding(),
        ),
        ...shellProviders(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    await signIn('MEDECIN');
  });

  afterEach(() => backend.verify());

  async function stable(): Promise<void> {
    await settle();
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  async function open(url = '/apps/prescriptions'): Promise<HTMLElement> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await stable();
    return harness.routeNativeElement as HTMLElement;
  }

  function list(): TestRequest {
    return backend.expectOne((request) => request.url === '/api/prescriptions');
  }

  it('test_rg17_lists_validated_draft_and_cancelled_prescriptions', async () => {
    const root = await open();
    list().flush({
      count: 3,
      results: [
        aPrescription({
          id: 'o-1',
          status: 'validated',
          number: 'ORD-2026-00012',
          validated_at: '2026-12-04T10:00:00Z',
          lines: [aLine(1), aLine(2)],
        }),
        aPrescription({ id: 'o-2', lines: [aLine(1)] }),
        aPrescription({ id: 'o-3', status: 'cancelled', number: 'ORD-2026-00011' }),
      ],
    });
    await stable();

    const textContent = root.textContent ?? '';
    expect(textContent).toContain(text.count(3));
    expect(textContent).toContain('ORD-2026-00012');
    expect(textContent).toContain(text.draftNumber);
    expect(textContent).toContain(text.medications(2));
    expect(textContent).toContain(text.medications(1));
    expect(textContent).toContain(text.medications(0));
    expect(textContent).toContain('Youssef Amrani');
    expect(textContent).toContain('Validée');
    expect(textContent).toContain('Annulée');
    expect(root.querySelector('a[href="/apps/prescriptions/o-1"]')).not.toBeNull();
  });

  it('test_ef15_search_and_filters_reach_the_api', async () => {
    const root = await open('/apps/prescriptions?q=amrani&filter=status:validated');
    const page = list();
    expect(page.request.params.get('search')).toBe('amrani');
    expect(page.request.params.get('status')).toBe('validated');
    page.flush({ count: 0, results: [] });
    await stable();

    expect(root.textContent).toContain(text.emptyFilteredTitle);
  });

  it('test_s9_4_empty_list_points_to_the_consultations', async () => {
    const root = await open();
    list().flush({ count: 0, results: [] });
    await stable();

    expect(root.textContent).toContain(text.emptyTitle);
    expect(root.querySelector('a[href="/apps/consultations"]')?.textContent).toContain(
      text.emptyAction,
    );
  });

  it('test_s9_4_load_error_offers_retry', async () => {
    const root = await open();
    list().flush(
      { code: 'server_error', message: 'x', fields: {} },
      { status: 500, statusText: 'Error' },
    );
    await stable();
    expect(root.textContent).toContain(text.loadError);

    (root.querySelector('[data-testid="retry"]') as HTMLButtonElement).click();
    await stable();
    list().flush({ count: 1, results: [aPrescription()] });
    await stable();

    expect(root.textContent).toContain('Youssef Amrani');
  });
});
