import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { MessageService } from 'primeng/api';

import { PaginatedUserList } from '../../core/api/models/paginated-user-list';
import { settle } from '../../core/auth/testing/auth-fakes';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { query } from '../../testing/dom';
import { aUser } from './testing/users-fixtures';
import { UsersListPage } from './users-list.page';

const text = fr.pages.users;

function page(users = [aUser()], count = users.length): PaginatedUserList {
  return { count, results: users };
}

describe('UsersListPage (EF-11)', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'apps/users', component: UsersListPage }]),
        ...shellProviders(),
      ],
    });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn('ADMIN');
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

  async function open(url = '/apps/users'): Promise<HTMLElement> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await stable();
    return harness.routeNativeElement as HTMLElement;
  }

  function listRequest(): TestRequest {
    return backend.expectOne((request) => request.url === '/api/users');
  }

  function params(request: TestRequest): Record<string, string[]> {
    const result: Record<string, string[]> = {};
    for (const key of request.request.params.keys()) {
      result[key] = request.request.params.getAll(key) ?? [];
    }
    return result;
  }

  function rowNames(root: HTMLElement): string[] {
    return [...root.querySelectorAll('tbody tr')].map((row) => row.textContent ?? '');
  }

  it('test_ef11_lists_accounts_with_role_and_status', async () => {
    const root = await open();
    const request = listRequest();
    expect(params(request)).toEqual({ page: ['1'] });
    request.flush(
      page([
        aUser(),
        aUser({
          id: 'u-2',
          full_name: 'Salma Bennani',
          email: 's.bennani@medicab.test',
          roles: ['SECRETAIRE', 'RESPONSABLE'],
          status: 'locked',
        }),
      ]),
    );
    await stable();

    const rows = rowNames(root);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('Karim Tazi');
    expect(rows[0]).toContain('Médecin');
    expect(rows[0]).toContain('Actif');
    expect(rows[1]).toContain('Secrétaire + Responsable du cabinet');
    expect(rows[1]).toContain('Verrouillé');
    expect(query<HTMLAnchorElement>(root, 'tbody a').getAttribute('href')).toBe('/apps/users/u-1');
    backend.verify();
  });

  it('test_ef11_search_and_filters_are_sent_to_the_api', async () => {
    await open('/apps/users?q=tazi&filter=role:MEDECIN&filter=status:inactive&page=2');
    const request = listRequest();

    expect(params(request)).toEqual({
      page: ['2'],
      search: ['tazi'],
      role: ['MEDECIN'],
      status: ['inactive'],
    });
    request.flush(page([aUser()], 30));
    await stable();

    // A new search replaces the term (single-value API) and goes back to page 1.
    await TestBed.inject(Router).navigateByUrl('/apps/users?q=bennani');
    await stable();
    expect(params(listRequest())).toEqual({ page: ['1'], search: ['bennani'] });
  });

  it('test_ef11_empty_result_offers_to_create_an_account', async () => {
    const root = await open('/apps/users?q=personne');
    listRequest().flush(page([]));
    await stable();

    expect(root.textContent).toContain(text.emptyFilteredTitle);
    const links = [...root.querySelectorAll<HTMLAnchorElement>('a')].filter((link) =>
      link.textContent?.includes(text.newUser),
    );
    expect(links.length).toBeGreaterThan(0);
    expect(links.every((link) => link.getAttribute('href') === '/apps/users/new')).toBe(true);
  });

  it('test_ef11_load_error_shows_retry_and_reloads', async () => {
    const root = await open();
    listRequest().flush(
      { code: 'server_error', message: 'Erreur', fields: {} },
      { status: 500, statusText: 'Server Error' },
    );
    await stable();

    expect(root.textContent).toContain(text.loadError);
    // The list renders the error itself: no extra toast (silentErrors).
    expect(TestBed.inject(MessageService).add).not.toHaveBeenCalled();

    query<HTMLButtonElement>(root, '[data-testid="retry"]').click();
    await stable();
    listRequest().flush(page());
    await stable();
    expect(rowNames(root)).toHaveLength(1);
  });
});
