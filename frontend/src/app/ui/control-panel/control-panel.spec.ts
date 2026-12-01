import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { MessageService } from 'primeng/api';

import { settle } from '../../core/auth/testing/auth-fakes';
import {
  DisplayPreference,
  DisplayPreferencesService,
  preferenceKey,
} from '../../core/preferences/display-preferences.service';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { query } from '../../testing/dom';
import { ControlPanel, Crumb } from './control-panel';
import { ControlPanelState, FilterOption, GroupByOption, ViewMode } from './control-panel.state';

const text = fr.controlPanel;

const FILTERS: FilterOption[] = [
  { id: 'active', label: 'Actif', group: 'Statut' },
  { id: 'archived', label: 'Archivé', group: 'Statut' },
  { id: 'cnss', label: 'CNSS', group: 'Couverture' },
  { id: 'cnops', label: 'CNOPS', group: 'Couverture' },
];
const GROUP_BYS: GroupByOption[] = [
  { id: 'coverage', label: 'Couverture' },
  { id: 'status', label: 'Statut' },
];
const VIEWS: ViewMode[] = ['list', 'kanban', 'calendar', 'graph'];
let initialTotal: number | null = 200;
let initialFilters: FilterOption[] = FILTERS;
let initialSingleSearch = false;
/** Single-value API (T-21 users list): one status and one search term at a time. */
const EXCLUSIVE_FILTERS: FilterOption[] = [
  { id: 'active', label: 'Actif', group: 'Statut', exclusive: true },
  { id: 'archived', label: 'Archivé', group: 'Statut', exclusive: true },
  { id: 'cnss', label: 'CNSS', group: 'Couverture' },
  { id: 'cnops', label: 'CNOPS', group: 'Couverture' },
];

/** In-memory display preferences, keyed like the real service (browser storage stays out). */
class MemoryPreferences {
  readonly store = new Map<string, string>();
  get(preference: DisplayPreference, scope?: string): string | null {
    return this.store.get(preferenceKey(preference, scope)) ?? null;
  }
  set(preference: DisplayPreference, value: string, scope?: string): void {
    this.store.set(preferenceKey(preference, scope), value);
  }
}
const MEDECIN_KEY = 'mc.favorites.user-medecin.patients';

@Component({
  imports: [ControlPanel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-control-panel
      [breadcrumb]="breadcrumb()"
      subtitle="200 fiches actives"
      [newLabel]="newLabel()"
      searchLabel="Rechercher un patient"
      searchPlaceholder="Nom, téléphone, CIN, n° de dossier…"
      [filters]="filters"
      [groupBys]="groupBys"
      [views]="views"
      [total]="total()"
      favoritesKey="patients"
      [singleSearch]="singleSearch"
      (create)="created = created + 1"
      (stateChange)="states.push($event)"
    />
  `,
})
class HostPage {
  readonly breadcrumb = signal<Crumb[]>([{ label: 'Patients' }]);
  readonly newLabel = signal<string | null>('Nouveau patient');
  readonly total = signal<number | null>(initialTotal);
  readonly filters = initialFilters;
  readonly singleSearch = initialSingleSearch;
  readonly groupBys = GROUP_BYS;
  readonly views = VIEWS;
  readonly states: ControlPanelState[] = [];
  created = 0;
}

describe('ControlPanel', () => {
  let harness: RouterTestingHarness;
  let host: HostPage;
  let preferences: MemoryPreferences;

  beforeEach(() => {
    initialTotal = 200;
    initialFilters = FILTERS;
    initialSingleSearch = false;
    preferences = new MemoryPreferences();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'patients', component: HostPage }]),
        ...shellProviders(),
        { provide: DisplayPreferencesService, useValue: preferences },
      ],
    });
    vi.spyOn(TestBed.inject(MessageService), 'add');
  });

  afterEach(() => {
    document.body.querySelectorAll('.cdk-overlay-container').forEach((node) => node.remove());
    vi.restoreAllMocks();
  });

  async function open(url = '/patients'): Promise<HTMLElement> {
    harness = await RouterTestingHarness.create();
    host = await harness.navigateByUrl(url, HostPage);
    await stable();
    return harness.routeNativeElement as HTMLElement;
  }

  async function stable(): Promise<void> {
    await settle();
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  function el(): HTMLElement {
    return harness.routeNativeElement as HTMLElement;
  }

  function url(): string {
    return decodeURIComponent(TestBed.inject(Router).url);
  }

  function facets(): string[] {
    return [...el().querySelectorAll('[data-testid="facet"]')].map(
      (facet) => facet.textContent?.trim() ?? '',
    );
  }

  function searchInput(): HTMLInputElement {
    return query<HTMLInputElement>(el(), '[data-testid="search-input"]');
  }

  async function type(value: string, key = 'Enter'): Promise<void> {
    const input = searchInput();
    input.value = value;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await stable();
  }

  async function openPanel(): Promise<HTMLElement> {
    query<HTMLButtonElement>(el(), '[data-testid="options-toggle"]').click();
    await stable();
    return query<HTMLElement>(document.body, '[data-testid="options-panel"]');
  }

  function toasts(): string[] {
    return vi
      .mocked(TestBed.inject(MessageService).add)
      .mock.calls.map(([message]) => message.detail ?? '');
  }

  async function click(target: HTMLElement): Promise<void> {
    target.click();
    await stable();
  }

  it('test_t15_typed_text_adds_search_facet_to_query', async () => {
    await open();

    await type('Amrani');
    await type('0612');

    expect(url()).toBe('/patients?q=Amrani&q=0612');
    expect(facets()).toEqual([`${text.searchFacet} : Amrani ou 0612`]);
    expect(searchInput().value).toBe('');
    expect(host.states.at(-1)?.search).toEqual(['Amrani', '0612']);
  });

  it('test_t15_blank_or_duplicate_term_is_ignored', async () => {
    await open('/patients?q=Amrani');

    await type('   ');
    await type('amrani');

    expect(url()).toBe('/patients?q=Amrani');
    expect(facets()).toHaveLength(1);
  });

  it('test_t15_removing_facet_updates_query', async () => {
    await open('/patients?q=Amrani&filter=active&filter=cnss&groupby=coverage&page=3');
    expect(facets()).toEqual([
      'Recherche : Amrani',
      'Statut : Actif',
      'Couverture : CNSS',
      'Par couverture',
    ]);

    await click(query(el(), `[aria-label="${text.removeFacet('Statut')}"]`));

    expect(url()).toBe('/patients?q=Amrani&filter=cnss&groupby=coverage');
    expect(facets()).toEqual(['Recherche : Amrani', 'Couverture : CNSS', 'Par couverture']);
    expect(document.activeElement).toBe(searchInput());

    await click(query(el(), `[aria-label="${text.removeGroupBy}"]`));
    await click(query(el(), `[aria-label="${text.removeSearch}"]`));

    expect(url()).toBe('/patients?filter=cnss');
  });

  it('test_t15_backspace_on_empty_input_removes_last_facet', async () => {
    await open('/patients?filter=active&groupby=coverage');

    await type('', 'Backspace');
    expect(url()).toBe('/patients?filter=active');

    await type('', 'Backspace');
    expect(url()).toBe('/patients');

    await type('', 'Backspace');
    expect(url()).toBe('/patients');
  });

  it('test_t15_filter_toggle_adds_facet_and_resets_page', async () => {
    await open('/patients?page=4');
    const panel = await openPanel();

    await click(query(panel, '[data-filter="active"]'));

    expect(url()).toBe('/patients?filter=active');
    expect(facets()).toEqual(['Statut : Actif']);
    // The panel stays open to pick several filters.
    expect(document.body.querySelector('[data-testid="options-panel"]')).not.toBeNull();

    await click(query(panel, '[data-filter="active"]'));
    expect(url()).toBe('/patients');
    expect(facets()).toEqual([]);
  });

  it('test_t15_filters_of_same_group_share_one_facet', async () => {
    await open();
    const panel = await openPanel();

    await click(query(panel, '[data-filter="active"]'));
    await click(query(panel, '[data-filter="archived"]'));
    await click(query(panel, '[data-filter="cnops"]'));

    expect(url()).toBe('/patients?filter=active&filter=archived&filter=cnops');
    expect(facets()).toEqual(['Statut : Actif ou Archivé', 'Couverture : CNOPS']);
  });

  it('test_ef11_exclusive_filter_replaces_its_sibling_only', async () => {
    initialFilters = EXCLUSIVE_FILTERS;
    await open();
    const panel = await openPanel();

    await click(query(panel, '[data-filter="active"]'));
    await click(query(panel, '[data-filter="cnss"]'));
    await click(query(panel, '[data-filter="archived"]'));
    await click(query(panel, '[data-filter="cnops"]'));

    // « Statut » is single-choice; « Couverture » keeps the OR of several filters.
    expect(url()).toBe('/patients?filter=cnss&filter=archived&filter=cnops');
    expect(facets()).toEqual(['Statut : Archivé', 'Couverture : CNSS ou CNOPS']);
    expect(query<HTMLInputElement>(panel, '[data-filter="active"]').checked).toBe(false);

    await click(query(panel, '[data-filter="archived"]'));
    expect(url()).toBe('/patients?filter=cnss&filter=cnops');
  });

  it('test_ef11_single_search_replaces_the_term', async () => {
    initialSingleSearch = true;
    await open('/patients?page=2');

    await type('Amrani');
    await type('Tazi');

    expect(url()).toBe('/patients?q=Tazi');
    expect(facets()).toEqual([`${text.searchFacet} : Tazi`]);
    expect(host.states.at(-1)?.search).toEqual(['Tazi']);
  });

  it('test_t15_group_by_adds_facet_to_query', async () => {
    await open();
    const panel = await openPanel();

    await click(query(panel, '[data-groupby="status"]'));
    await click(query(panel, '[data-groupby="coverage"]'));

    expect(url()).toBe('/patients?groupby=status&groupby=coverage');
    expect(facets()).toEqual(['Par statut > couverture']);
  });

  it('test_t15_url_restores_state_on_reload', async () => {
    await open('/patients?q=Amrani&filter=archived&groupby=coverage&view=kanban&page=2');

    expect(facets()).toEqual(['Recherche : Amrani', 'Statut : Archivé', 'Par couverture']);
    expect(query(el(), '[data-view="kanban"]').getAttribute('aria-pressed')).toBe('true');
    expect(query(el(), '[data-view="list"]').getAttribute('aria-pressed')).toBe('false');
    expect(query(el(), '[data-testid="pager-range"]').textContent?.trim()).toBe('26-50 / 200');
    expect(host.states.at(-1)).toEqual({
      search: ['Amrani'],
      filters: ['archived'],
      groupBy: ['coverage'],
      view: 'kanban',
      page: 2,
    });

    const panel = await openPanel();
    expect(query<HTMLInputElement>(panel, '[data-filter="archived"]').checked).toBe(true);
    expect(query<HTMLInputElement>(panel, '[data-filter="active"]').checked).toBe(false);
    expect(query<HTMLInputElement>(panel, '[data-groupby="coverage"]').checked).toBe(true);
  });

  it('test_t15_unknown_url_params_are_ignored', async () => {
    await open('/patients?filter=hacked&groupby=nope&view=table&page=zero&other=kept');

    expect(facets()).toEqual([]);
    expect(query(el(), '[data-view="list"]').getAttribute('aria-pressed')).toBe('true');
    expect(query(el(), '[data-testid="pager-range"]').textContent?.trim()).toBe('1-25 / 200');

    await type('Amrani');
    // Params the control panel does not own are left untouched.
    expect(url()).toContain('other=kept');
    expect(url()).toContain('q=Amrani');
  });

  it('test_t15_view_switcher_updates_query', async () => {
    await open();
    const group = query(el(), `[role="group"][aria-label="${text.views}"]`);
    expect(group.querySelectorAll('button')).toHaveLength(4);
    expect(query(group, '[data-view="graph"]').getAttribute('aria-label')).toBe(text.view.graph);

    await click(query(group, '[data-view="calendar"]'));
    expect(url()).toBe('/patients?view=calendar');
    expect(query(el(), '[data-view="calendar"]').getAttribute('aria-pressed')).toBe('true');

    await click(query(el(), '[data-view="list"]'));
    expect(url()).toBe('/patients');
  });

  it('test_t15_pager_range_and_navigation', async () => {
    await open();
    expect(query(el(), '[data-testid="pager-range"]').textContent?.trim()).toBe('1-25 / 200');

    await click(query(el(), '[data-testid="next-page"]'));
    expect(url()).toBe('/patients?page=2');
    expect(query(el(), '[data-testid="pager-range"]').textContent?.trim()).toBe('26-50 / 200');

    await click(query(el(), '[data-testid="previous-page"]'));
    expect(url()).toBe('/patients');

    host.total.set(1250);
    await stable();
    expect(query(el(), '[data-testid="pager-range"]').textContent).toContain('1 250');
  });

  it('test_t15_pager_disabled_at_ends_and_hidden_without_total', async () => {
    await open('/patients?page=8');
    expect(query(el(), '[data-testid="pager-range"]').textContent?.trim()).toBe('176-200 / 200');
    expect(query<HTMLButtonElement>(el(), '[data-testid="next-page"]').disabled).toBe(true);
    expect(query<HTMLButtonElement>(el(), '[data-testid="previous-page"]').disabled).toBe(false);

    await click(query(el(), '[data-testid="previous-page"]'));
    await click(query(el(), '[data-testid="previous-page"]'));
    await click(query(el(), '[data-testid="previous-page"]'));
    await click(query(el(), '[data-testid="previous-page"]'));
    await click(query(el(), '[data-testid="previous-page"]'));
    await click(query(el(), '[data-testid="previous-page"]'));
    await click(query(el(), '[data-testid="previous-page"]'));
    expect(query<HTMLButtonElement>(el(), '[data-testid="previous-page"]').disabled).toBe(true);

    host.total.set(0);
    await stable();
    expect(el().querySelector('[data-testid="pager-range"]')).toBeNull();
  });

  it('test_t15_page_beyond_last_is_clamped_only_when_total_is_known', async () => {
    initialTotal = null;
    await open('/patients?page=40');
    // Unknown total: the requested page is kept, no navigation loop.
    expect(url()).toBe('/patients?page=40');
    expect(el().querySelector('[data-testid="pager-range"]')).toBeNull();

    host.total.set(60);
    await stable();
    expect(url()).toBe('/patients?page=3');
    expect(query(el(), '[data-testid="pager-range"]').textContent?.trim()).toBe('51-60 / 60');
  });

  it('test_t15_favorite_saved_per_user_and_reapplied', async () => {
    await signIn('MEDECIN');
    await open('/patients?q=Amrani&filter=active&groupby=coverage&view=kanban');

    let panel = await openPanel();
    expect(panel.textContent).toContain(text.noFavorites);
    await click(query(panel, '[data-testid="save-favorite"]'));
    const name = query<HTMLInputElement>(document.body, '[data-testid="favorite-name"]');
    expect(document.body.textContent).toContain(text.saveBody);
    name.value = 'Actifs par couverture';
    name.dispatchEvent(new Event('input'));
    await click(query(document.body, '[data-testid="confirm-save"]'));

    const stored = preferences.store.get(MEDECIN_KEY) ?? '';
    expect(JSON.parse(stored)).toEqual([
      { name: 'Actifs par couverture', filters: ['active'], groupBy: ['coverage'], view: 'kanban' },
    ]);
    // Typed text may name a patient: it is never kept in the browser.
    expect(stored).not.toContain('Amrani');
    expect(toasts()).toContain(text.favoriteSaved('Actifs par couverture'));

    await TestBed.inject(Router).navigateByUrl('/patients');
    await stable();
    expect(facets()).toEqual([]);

    panel = await openPanel();
    await click(query(panel, `[aria-label="${text.applyFavorite('Actifs par couverture')}"]`));
    expect(url()).toBe('/patients?filter=active&groupby=coverage&view=kanban');
    expect(document.body.querySelector('[data-testid="options-panel"]')).toBeNull();

    await signIn('SECRETAIRE');
    await stable();
    panel = await openPanel();
    expect(panel.querySelectorAll('[data-testid="apply-favorite"]')).toHaveLength(0);
    expect(panel.textContent).toContain(text.noFavorites);
  });

  it('test_t15_favorite_name_required_and_unique', async () => {
    await signIn('MEDECIN');
    preferences.store.set(
      MEDECIN_KEY,
      JSON.stringify([{ name: 'Actifs', filters: ['active'], groupBy: [], view: 'list' }]),
    );
    await open();

    await click(query(await openPanel(), '[data-testid="save-favorite"]'));
    const name = query<HTMLInputElement>(document.body, '[data-testid="favorite-name"]');

    await click(query(document.body, '[data-testid="confirm-save"]'));
    expect(document.body.textContent).toContain(fr.validation.required);
    expect(document.activeElement).toBe(name);

    name.value = ' actifs ';
    name.dispatchEvent(new Event('input'));
    await click(query(document.body, '[data-testid="confirm-save"]'));
    expect(document.body.textContent).toContain(text.favoriteNameTaken);
    expect(name.getAttribute('aria-invalid')).toBe('true');

    name.value = 'x'.repeat(61);
    name.dispatchEvent(new Event('input'));
    await click(query(document.body, '[data-testid="confirm-save"]'));
    expect(document.body.textContent).toContain(text.favoriteNameTooLong(60));
    expect(JSON.parse(preferences.store.get(MEDECIN_KEY) ?? '')).toHaveLength(1);
  });

  it('test_t15_favorite_delete_asks_confirmation_naming_it', async () => {
    await signIn('MEDECIN');
    preferences.store.set(
      MEDECIN_KEY,
      JSON.stringify([
        { name: 'Actifs', filters: ['active'], groupBy: [], view: 'list' },
        { name: 'Archivés', filters: ['archived'], groupBy: [], view: 'list' },
      ]),
    );
    await open();

    await click(query(await openPanel(), `[aria-label="${text.deleteFavorite('Archivés')}"]`));
    const dialog = query(document.body, '[role="alertdialog"]');
    expect(query(dialog, '[data-testid="delete-body"]').textContent).toContain('« Archivés »');

    // Cancel keeps it.
    await click(query(dialog, 'button'));
    expect(preferences.store.get(MEDECIN_KEY)).toContain('Archivés');

    await click(query(await openPanel(), `[aria-label="${text.deleteFavorite('Archivés')}"]`));
    await click(query(document.body, '[data-testid="confirm-delete"]'));

    const stored = preferences.store.get(MEDECIN_KEY) ?? '';
    expect(stored).not.toContain('Archivés');
    expect(stored).toContain('Actifs');
    expect(toasts()).toContain(text.favoriteDeleted('Archivés'));
  });

  it('test_t15_favorites_need_a_signed_in_user', async () => {
    await open();

    const panel = await openPanel();

    expect(query(panel, '[data-testid="favorites-signed-out"]').textContent).toContain(
      text.favoritesSignedOut,
    );
    expect(panel.querySelector('[data-testid="save-favorite"]')).toBeNull();
  });

  it('test_t15_breadcrumb_and_new_button', async () => {
    await open();

    const nav = query(el(), `nav[aria-label="${text.breadcrumb}"]`);
    expect(query(nav, 'h1[aria-current="page"]').textContent?.trim()).toBe('Patients');
    expect(query(el(), '[data-testid="subtitle"]').textContent?.trim()).toBe('200 fiches actives');
    const create = query<HTMLButtonElement>(el(), '[data-testid="new"]');
    expect(create.textContent?.trim()).toBe('Nouveau patient');

    await click(create);
    expect(host.created).toBe(1);

    host.breadcrumb.set([
      { label: 'Patients', link: '/patients' },
      { label: 'Dossiers' },
      { label: 'Amrani Youssef' },
    ]);
    await stable();
    const items = nav.querySelectorAll('li');
    expect(items).toHaveLength(3);
    expect(query(items[0], 'a').getAttribute('href')).toBe('/patients');
    // A parent crumb without a link is plain text, never an unreachable <a>.
    expect(items[1].querySelector('a')).toBeNull();
    expect(query(nav, 'h1[aria-current="page"]').textContent?.trim()).toBe('Amrani Youssef');
  });

  it('test_t15_new_button_hidden_without_label', async () => {
    await open();

    host.newLabel.set(null);
    await stable();

    expect(el().querySelector('[data-testid="new"]')).toBeNull();
  });

  it('test_t15_escape_closes_panel_and_restores_focus', async () => {
    await open();
    const toggle = query<HTMLButtonElement>(el(), '[data-testid="options-toggle"]');

    const panel = await openPanel();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-controls')).toBe(panel.id);
    expect(panel.contains(document.activeElement)).toBe(true);

    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await stable();

    expect(document.body.querySelector('[data-testid="options-panel"]')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
  });
});
