import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { MessageService } from 'primeng/api';

import { AuditEvent } from '../../core/api/models/audit-event';
import { AuditFacets } from '../../core/api/models/audit-facets';
import { settle } from '../../core/auth/testing/auth-fakes';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { AuditLogPage } from './audit-log.page';

const text = fr.pages.audit;
const ACTOR = '11111111-2222-3333-4444-555555555555';
const LIST_URL = '/api/audit/events';
const EXPORT_URL = '/api/audit/events/export';
const FACETS_URL = '/api/audit/facets';

const FACETS: AuditFacets = {
  actors: [
    { id: ACTOR, name: 'Nadia Ouazzani', roles: ['SECRETAIRE'], is_active: true },
    {
      id: '99999999-2222-3333-4444-555555555555',
      name: 'Ancien Compte',
      roles: ['MEDECIN', 'RESPONSABLE'],
      is_active: false,
    },
  ],
  resource_types: [{ value: 'patients.patient', label: 'Patient' }],
};

function anEvent(id: number, overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id,
    created_at: '2026-12-05T09:30:00Z',
    actor: { id: ACTOR, name: 'Nadia Ouazzani' },
    actor_role: 'SECRETAIRE',
    action: 'patient.create',
    action_label: 'Création de patient',
    resource_type: 'patients.patient',
    resource_id: `res-${id}`,
    ip: '10.0.0.1',
    request_id: 'req-1',
    result: 'success',
    details: { file_number: 'P-2026-00001' },
    ...overrides,
  };
}

/** The element of `selector` inside `root`; fails the test when it is missing. */
function find<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Élément introuvable : ${selector}`);
  return element;
}

describe('AuditLogPage (EF-58, EF-59)', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;
  let toasts: ReturnType<typeof vi.spyOn>;

  async function setup(): Promise<void> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [{ path: 'apps/audit', component: AuditLogPage }],
          withComponentInputBinding(),
        ),
        ...shellProviders(),
      ],
    });
    toasts = vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn('RESPONSABLE');
  }

  afterEach(() => {
    backend.verify();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function stable(): Promise<void> {
    await settle();
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  async function open(url = '/apps/audit'): Promise<HTMLElement> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await stable();
    return harness.routeNativeElement as HTMLElement;
  }

  function list(): TestRequest {
    return backend.expectOne((request) => request.url === LIST_URL);
  }

  function facets(body: AuditFacets | null = FACETS): void {
    const request = backend.expectOne(FACETS_URL);
    if (body) request.flush(body);
    else request.flush({}, { status: 500, statusText: 'Error' });
  }

  it('test_ef58_ef59_lists_events_read_only_with_filter_choices', async () => {
    await setup();
    const root = await open();
    facets();
    const page = list();
    expect(page.request.params.get('page')).toBe('1');
    page.flush({ count: 2, results: [anEvent(1), anEvent(2, { result: 'denied', actor: null })] });
    await stable();

    expect(root.textContent).toContain(text.count(2));
    expect(root.textContent).toContain('Création de patient');
    expect(root.textContent).toContain('Patient · res-1');
    expect(root.textContent).toContain('file_number : P-2026-00001');
    expect(root.textContent).toContain(text.systemActor);
    expect(root.textContent).toContain(text.readOnly);
    const actors = [...root.querySelectorAll('#audit-actor option')].map((o) =>
      o.textContent?.trim(),
    );
    expect(actors).toEqual([text.allActors, 'Nadia Ouazzani', text.inactiveActor('Ancien Compte')]);
    expect(root.querySelectorAll('#audit-action option')).toHaveLength(
      Object.keys(text.actions).length + 1,
    );
    // Read only (EF-58): no create button, no row link, no row action.
    expect(root.querySelector('a[href^="/apps/audit/"]')).toBeNull();
    expect(root.textContent).not.toContain('Nouveau');
  });

  it('test_ef59_url_filters_reach_the_api_and_apply_updates_the_url', async () => {
    await setup();
    const root = await open(`/apps/audit?actor=${ACTOR}&action=login.failure&from=2026-11-01`);
    facets();
    const first = list();
    expect(first.request.params.get('actor')).toBe(ACTOR);
    expect(first.request.params.get('action')).toBe('login.failure');
    expect(first.request.params.get('date_from')).toBe('2026-11-01');
    first.flush({ count: 0, results: [] });
    await stable();
    expect(root.textContent).toContain(text.emptyFilteredTitle);
    expect(find<HTMLSelectElement>(root, '#audit-action').value).toBe('login.failure');

    const resource = find<HTMLSelectElement>(root, '#audit-resource');
    resource.value = 'patients.patient';
    resource.dispatchEvent(new Event('change'));
    find<HTMLButtonElement>(root, '[data-testid="filter-apply"]').click();
    await stable();
    const second = list();
    expect(second.request.params.get('resource_type')).toBe('patients.patient');
    expect(second.request.params.get('actor')).toBe(ACTOR);
    second.flush({ count: 1, results: [anEvent(3)] });
    await stable();

    find<HTMLButtonElement>(root, '[data-testid="filter-clear"]').click();
    await stable();
    const cleared = list();
    expect(cleared.request.params.keys()).toEqual(['page']);
    cleared.flush({ count: 0, results: [] });
    await stable();
    expect(root.textContent).toContain(text.emptyTitle);
  });

  it('test_ef59_end_before_start_is_refused_inline', async () => {
    await setup();
    const root = await open();
    facets();
    list().flush({ count: 0, results: [] });
    await stable();
    const start = find<HTMLInputElement>(root, '#audit-start');
    const end = find<HTMLInputElement>(root, '#audit-end');
    start.value = '2026-12-05';
    start.dispatchEvent(new Event('input'));
    end.value = '2026-12-01';
    end.dispatchEvent(new Event('input'));
    find<HTMLButtonElement>(root, '[data-testid="filter-apply"]').click();
    await stable();
    expect(root.querySelector('#audit-end-error')?.textContent?.trim()).toBe(text.endBeforeStart);
    expect(document.activeElement).toBe(end);
    backend.expectNone((request) => request.url === LIST_URL);
  });

  it('test_ef59_csv_export_takes_the_filters_without_the_page', async () => {
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    await setup();
    const root = await open('/apps/audit?action=data.export&page=2');
    facets();
    list().flush({ count: 30, results: [anEvent(1)] });
    await stable();
    find<HTMLButtonElement>(root, '[data-testid="audit-export"]').click();
    await stable();
    const request = backend.expectOne((r) => r.url === EXPORT_URL);
    expect(request.request.params.get('action')).toBe('data.export');
    expect(request.request.params.has('page')).toBe(false);
    request.flush('\uFEFFHorodatage;Utilisateur', {
      headers: { 'Content-Disposition': 'attachment; filename="journal-audit-x.csv"' },
    });
    await stable();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0][0];
    // One UTF-8 BOM (accents in spreadsheet software), never two.
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes.slice(0, 4)]).toEqual([0xef, 0xbb, 0xbf, 'H'.charCodeAt(0)]);
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({ detail: text.exported('journal-audit-x.csv') }),
    );
  });

  it('test_ef59_load_and_facet_errors_are_shown_with_retry', async () => {
    await setup();
    const root = await open();
    facets(null);
    list().flush({}, { status: 500, statusText: 'Error' });
    await stable();
    expect(root.querySelector('[data-testid="facets-error"]')?.textContent?.trim()).toBe(
      text.facetsError,
    );
    expect(root.textContent).toContain(text.loadError);
    const retry = [...root.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Réessayer'),
    );
    expect(retry).toBeDefined();
    retry?.click();
    await stable();
    list().flush({ count: 1, results: [anEvent(4)] });
    await stable();
    expect(root.textContent).not.toContain(text.loadError);
    // Without the facets, the resource shows its raw type instead of its label.
    expect(root.textContent).toContain('patients.patient · res-4');
  });
});
