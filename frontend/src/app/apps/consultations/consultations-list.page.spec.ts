import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { settle } from '../../core/auth/testing/auth-fakes';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { ConsultationsListPage } from './consultations-list.page';
import { consultationsListParams } from './consultations-list.model';
import { AUTHOR_ID, aConsultation } from './testing/consultation-fixtures';

const text = fr.pages.consultations.list;
const STATE = { filters: [] as string[], search: [] as string[], page: 1 };

describe('consultationsListParams (M-06, EF-15)', () => {
  it('test_ef15_search_goes_to_the_patient_search', () => {
    expect(consultationsListParams({ ...STATE, search: ['  amrani '] }, AUTHOR_ID)).toEqual({
      page: 1,
      search: 'amrani',
    });
  });

  it('test_m06_status_mine_and_period_filters', () => {
    const params = consultationsListParams(
      { ...STATE, filters: ['status:finalized', 'mine', 'period:month'], page: 2 },
      AUTHOR_ID,
      '2026-12-06',
    );
    expect(params).toEqual({
      page: 2,
      status: 'finalized',
      doctor: AUTHOR_ID,
      date_from: '2026-12-01',
      date_to: '2026-12-06',
    });
    expect(
      consultationsListParams({ ...STATE, filters: ['period:today'] }, null, '2026-12-06'),
    ).toEqual({ page: 1, date_from: '2026-12-06', date_to: '2026-12-06' });
  });

  it('test_m06_mine_without_a_signed_in_user_is_ignored', () => {
    expect(consultationsListParams({ ...STATE, filters: ['mine'] }, null)).toEqual({ page: 1 });
  });
});

describe('ConsultationsListPage (M-06, RG-30)', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [{ path: 'apps/consultations', component: ConsultationsListPage }],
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

  async function open(url = '/apps/consultations'): Promise<HTMLElement> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await stable();
    return harness.routeNativeElement as HTMLElement;
  }

  function list(): TestRequest {
    return backend.expectOne((request) => request.url === '/api/consultations');
  }

  it('test_m06_lists_consultations_with_patient_and_link_to_the_workspace', async () => {
    const root = await open();
    const page = list();
    expect(page.request.params.get('page')).toBe('1');
    page.flush({
      count: 2,
      results: [
        aConsultation({ id: 'c-1', visit_reason: 'Toux', status: 'finalized' }),
        aConsultation({
          id: 'c-2',
          patient_detail: {
            id: 'p-2',
            file_number: 'P-2026-00040',
            first_name: 'Hélène',
            last_name: 'Bennani',
          },
        }),
      ],
    });
    await stable();

    const textContent = root.textContent ?? '';
    expect(textContent).toContain(text.count(2));
    expect(textContent).toContain('Youssef Amrani');
    expect(textContent).toContain('P-2026-00040');
    expect(textContent).toContain('Toux');
    expect(textContent).toContain('Finalisée');
    expect(textContent).toContain('Brouillon');
    const link = root.querySelector('a[href="/apps/consultations/c-1"]');
    expect(link).not.toBeNull();
  });

  it('test_ef15_search_and_filters_reach_the_api', async () => {
    await open('/apps/consultations?q=amrani&filter=status:draft&filter=mine');
    const page = list();
    expect(page.request.params.get('search')).toBe('amrani');
    expect(page.request.params.get('status')).toBe('draft');
    expect(page.request.params.get('doctor')).toBe(AUTHOR_ID);
    page.flush({ count: 0, results: [] });
    await stable();

    const root = harness.routeNativeElement as HTMLElement;
    expect(root.textContent).toContain(text.emptyFilteredTitle);
    expect(root.textContent).not.toContain(text.emptyAction);
  });

  it('test_s9_4_empty_list_points_to_the_waiting_room', async () => {
    const root = await open();
    list().flush({ count: 0, results: [] });
    await stable();

    expect(root.textContent).toContain(text.emptyTitle);
    expect(root.querySelector('a[href="/apps/waiting-room"]')?.textContent).toContain(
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
    list().flush({ count: 1, results: [aConsultation()] });
    await stable();

    expect(root.textContent).not.toContain(text.loadError);
    expect(root.textContent).toContain('Youssef Amrani');
  });
});
