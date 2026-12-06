import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { MessageService } from 'primeng/api';

import { PaginatedPatientList } from '../../core/api/models/paginated-patient-list';
import { Patient } from '../../core/api/models/patient';
import { settle } from '../../core/auth/testing/auth-fakes';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { query } from '../../testing/dom';
import { PatientsListPage } from './patients-list.page';
import { aPatient } from './testing/patients-fixtures';

const text = fr.pages.patients;

function page(patients: Patient[] = [aPatient()], count = patients.length): PaginatedPatientList {
  return { count, results: patients };
}

describe('PatientsListPage (EF-14, EF-15, EF-17)', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            { path: 'apps/patients', component: PatientsListPage },
            {
              path: 'apps/patients/archives',
              component: PatientsListPage,
              data: { archived: true },
            },
          ],
          withComponentInputBinding(),
        ),
        ...shellProviders(),
      ],
    });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn('SECRETAIRE');
  });

  afterEach(() => {
    document.body.querySelectorAll('.cdk-overlay-container').forEach((node) => node.remove());
    vi.restoreAllMocks();
  });

  async function stable(): Promise<void> {
    await settle();
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  async function open(url = '/apps/patients'): Promise<HTMLElement> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await stable();
    return harness.routeNativeElement as HTMLElement;
  }

  function listRequest(): TestRequest {
    return backend.expectOne((request) => request.url === '/api/patients');
  }

  function params(request: TestRequest): Record<string, string[]> {
    const result: Record<string, string[]> = {};
    for (const key of request.request.params.keys()) {
      result[key] = request.request.params.getAll(key) ?? [];
    }
    return result;
  }

  function rows(root: HTMLElement): string[] {
    return [...root.querySelectorAll('tbody tr')].map((row) => row.textContent ?? '');
  }

  it('test_ef15_lists_active_files_with_age_coverage_and_status', async () => {
    const root = await open();
    const request = listRequest();
    expect(params(request)).toEqual({ page: ['1'] });
    request.flush(
      page(
        [
          aPatient(),
          aPatient({
            id: 'p-2',
            first_name: 'Sarah',
            last_name: 'Bénali',
            file_number: 'P-2026-00031',
            age: 1,
            coverage_organism: 'NONE',
          }),
        ],
        200,
      ),
    );
    await stable();

    const lines = rows(root);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('Youssef Amrani');
    expect(lines[0]).toContain('P-2026-00012');
    expect(lines[0]).toContain('42 ans');
    expect(lines[0]).toContain('CNSS');
    expect(lines[0]).toContain('Actif');
    expect(lines[1]).toContain('1 an');
    expect(lines[1]).toContain('Aucune couverture');
    expect(query<HTMLAnchorElement>(root, 'tbody a').getAttribute('href')).toBe(
      '/apps/patients/p-1',
    );
    expect(query(root, '[data-testid="subtitle"]').textContent).toContain('200 fiches actives');
    backend.verify();
  });

  it('test_ef14_search_coverage_and_sort_are_sent_to_the_api', async () => {
    await open(
      '/apps/patients?q=benali&filter=coverage:CNOPS&filter=status:merged&order=-name&page=2',
    );
    expect(params(listRequest())).toEqual({
      page: ['2'],
      ordering: ['-last_name'],
      search: ['benali'],
      coverage_organism: ['CNOPS'],
      status: ['merged'],
    });
    backend.verify();
  });

  it('test_ef15_kanban_view_groups_cards_by_coverage', async () => {
    const root = await open('/apps/patients?view=kanban');
    listRequest().flush(
      page([aPatient({ is_ald: true }), aPatient({ id: 'p-2', coverage_organism: 'CNOPS' })]),
    );
    await stable();

    const columns = [...root.querySelectorAll<HTMLElement>('[data-testid="kanban-column"]')];
    const headings = columns.map((column) => column.querySelector('h2, h3')?.textContent ?? '');
    ['CNSS', 'CNOPS', 'AMO Tadamon', 'Assurance privée', 'Aucune couverture'].forEach(
      (label, index) => expect(headings[index]).toContain(label),
    );
    const cnss = columns[0];
    expect(cnss?.textContent).toContain('Youssef Amrani');
    expect(cnss?.textContent).toContain(text.ald);
    expect(root.querySelector('table')).toBeNull();
  });

  it('test_ef12_empty_list_offers_to_create_the_first_patient', async () => {
    const root = await open();
    listRequest().flush(page([]));
    await stable();

    expect(root.textContent).toContain(text.emptyTitle);
    const action = [...root.querySelectorAll<HTMLAnchorElement>('a')].find((link) =>
      link.textContent?.includes(text.emptyAction),
    );
    expect(action?.getAttribute('href')).toBe('/apps/patients/new');
  });

  it('test_ef15_load_error_shows_retry_and_reloads', async () => {
    const root = await open();
    listRequest().flush(
      { code: 'server_error', message: 'Erreur', fields: {} },
      { status: 500, statusText: 'Server Error' },
    );
    await stable();
    expect(root.textContent).toContain(text.loadError);
    expect(TestBed.inject(MessageService).add).not.toHaveBeenCalled();

    query<HTMLButtonElement>(root, '[data-testid="retry"]').click();
    await stable();
    listRequest().flush(page());
    await stable();
    expect(rows(root)).toHaveLength(1);
  });

  it('test_ef17_archives_lists_archived_files_without_creation', async () => {
    const root = await open('/apps/patients/archives');
    const request = listRequest();
    expect(params(request)).toEqual({ page: ['1'], status: ['archived'] });
    request.flush(page([]));
    await stable();

    expect(root.textContent).toContain(text.archivedTitle);
    expect(root.textContent).toContain(text.emptyArchivedTitle);
    expect(root.querySelector('[data-testid="new"]')).toBeNull();
    expect(root.querySelector('[data-testid="empty-action"]')).toBeNull();
    // A status filter in the URL cannot widen the « Archivés » screen.
    await TestBed.inject(Router).navigateByUrl(
      '/apps/patients/archives?q=amrani&filter=status:active',
    );
    await stable();
    expect(params(listRequest())).toEqual({
      page: ['1'],
      search: ['amrani'],
      status: ['archived'],
    });
  });

  it('test_ef14_new_search_goes_back_to_page_one', async () => {
    await open('/apps/patients?page=3');
    listRequest().flush(page([aPatient()], 80));
    await stable();
    await TestBed.inject(Router).navigateByUrl('/apps/patients?q=0612');
    await stable();
    expect(params(listRequest())).toEqual({ page: ['1'], search: ['0612'] });
  });
});
