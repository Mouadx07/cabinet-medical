import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { settle } from '../../core/auth/testing/auth-fakes';
import { fr } from '../../i18n/fr';
import { query } from '../../testing/dom';
import { SKELETON_DELAY_MS } from '../states/loading';
import { BulkAction, BulkActionEvent, ListView, RowAction, RowActionEvent } from './list-view';
import { ListColumn, ListGroup, SortState, groupRows } from './list-view.model';

const text = fr.listView;
const NBSP = ' ';

interface Row {
  readonly id: string;
  readonly name: string;
  readonly file: string;
  readonly nextVisit: string | null;
  readonly balance: string;
  readonly status: string;
  readonly coverage: string;
}

const COLUMNS: ListColumn<Row>[] = [
  { key: 'name', label: 'Patient', sortable: true, avatar: true },
  { key: 'file', label: 'N° dossier', muted: true },
  { key: 'nextVisit', label: 'Prochain rendez-vous', type: 'date', sortable: true },
  { key: 'balance', label: 'Solde dû', type: 'money', sortable: true, sum: true },
  {
    key: 'status',
    label: 'Statut',
    type: 'status',
    statuses: {
      active: { label: 'Actif', tone: 'success' },
      follow: { label: 'À suivre', tone: 'warning' },
    },
  },
];

const ROWS: Row[] = [
  row('1', 'Youssef Amrani', '250.00', 'active', 'CNSS', '2026-12-08'),
  row('2', 'Sarah Bénali', '0.00', 'active', 'CNSS', null),
  row('3', 'Omar Idrissi', '200.00', 'follow', 'CNSS', '2026-12-09'),
  row('4', 'Nadia El Fassi', '0.00', 'active', 'CNOPS', null),
];
const BULK: BulkAction[] = [
  { id: 'export', label: 'Exporter' },
  { id: 'archive', label: 'Archiver', danger: true },
];

function row(
  id: string,
  name: string,
  balance: string,
  status: string,
  coverage: string,
  nextVisit: string | null,
): Row {
  return { id, name, file: `P-2026-0000${id}`, nextVisit, balance, status, coverage };
}

@Component({
  imports: [ListView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-list-view
      caption="Liste des patients"
      [columns]="columns()"
      [rows]="rows()"
      [groups]="groups()"
      [rowId]="rowId"
      [rowLabel]="rowLabel"
      [rowLink]="rowLink()"
      [loading]="loading()"
      [error]="error()"
      emptyTitle="Aucun patient"
      emptyBody="Les patients enregistrés apparaîtront ici."
      emptyActionLabel="Créer le premier patient"
      [emptyActionLink]="emptyLink()"
      [bulkActions]="bulkActions()"
      [rowActions]="rowActions()"
      (sortChange)="sorts.push($event)"
      (rowAction)="rowEvents.push($event)"
      (bulkAction)="bulkEvents.push($event)"
      (retry)="retries = retries + 1"
      (create)="creates = creates + 1"
    />
  `,
})
class HostPage {
  readonly columns = signal<readonly ListColumn<Row>[]>(COLUMNS);
  readonly rows = signal<readonly Row[]>(ROWS);
  readonly groups = signal<readonly ListGroup<Row>[] | null>(null);
  readonly rowLink = signal<((row: Row) => string) | null>((r: Row) => `/patients/${r.id}`);
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly emptyLink = signal<string | null>('/patients/new');
  readonly bulkActions = signal<readonly BulkAction[]>(BULK);
  readonly rowActions = signal<readonly RowAction<Row>[]>([]);
  readonly rowEvents: RowActionEvent<Row>[] = [];
  readonly rowId = (r: Row) => r.id;
  readonly rowLabel = (r: Row) => r.name;
  readonly sorts: (SortState | null)[] = [];
  readonly bulkEvents: BulkActionEvent<Row>[] = [];
  retries = 0;
  creates = 0;
}

@Component({ changeDetection: ChangeDetectionStrategy.OnPush, template: '{{ heading }}' })
class FormPage {
  readonly heading = 'Fiche';
}

describe('ListView (cahier §9.3, §9.4, EF-15)', () => {
  let harness: RouterTestingHarness;
  let host: HostPage;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'patients', component: HostPage },
          { path: 'patients/:id', component: FormPage },
        ]),
      ],
    });
  });

  afterEach(() => vi.useRealTimers());

  async function open(url = '/patients'): Promise<HTMLElement> {
    harness = await RouterTestingHarness.create();
    host = await harness.navigateByUrl(url, HostPage);
    await stable();
    return el();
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

  function header(key: string): HTMLElement {
    return query(el(), `th[data-column="${key}"]`);
  }

  function rows(): HTMLElement[] {
    return [...el().querySelectorAll<HTMLElement>('[data-testid="row"]')];
  }

  function cell(rowIndex: number, key: string): HTMLElement {
    return query(rows()[rowIndex], `td[data-column="${key}"]`);
  }

  function rowBoxes(): HTMLInputElement[] {
    return [...el().querySelectorAll<HTMLInputElement>('[data-testid="select-row"]')];
  }

  function selectAll(): HTMLInputElement {
    return query<HTMLInputElement>(el(), '[data-testid="select-all"]');
  }

  /** Grid column where a cell starts (sum of the colspans before it). */
  function columnStart(cellElement: Element): number {
    let start = 0;
    for (let sibling = cellElement.previousElementSibling; sibling;) {
      start += Number(sibling.getAttribute('colspan') ?? 1);
      sibling = sibling.previousElementSibling;
    }
    return start;
  }

  async function click(element: HTMLElement): Promise<void> {
    element.click();
    await stable();
  }

  it('test_ef15_header_click_sorts_by_column_in_url_and_resets_page', async () => {
    await open('/patients?page=3&q=amrani');
    expect(host.sorts).toEqual([null]);
    expect(header('name').getAttribute('aria-sort')).toBe('none');
    expect(header('file').hasAttribute('aria-sort')).toBe(false); // not sortable

    await click(query(header('name'), 'button'));
    expect(url()).toBe('/patients?q=amrani&order=name');
    expect(header('name').getAttribute('aria-sort')).toBe('ascending');

    await click(query(header('name'), 'button'));
    expect(url()).toBe('/patients?q=amrani&order=-name');
    expect(header('name').getAttribute('aria-sort')).toBe('descending');

    await click(query(header('balance'), 'button'));
    expect(url()).toBe('/patients?q=amrani&order=balance');
    expect(header('name').getAttribute('aria-sort')).toBe('none');
    expect(host.sorts).toEqual([
      null,
      { field: 'name', direction: 'asc' },
      { field: 'name', direction: 'desc' },
      { field: 'balance', direction: 'asc' },
    ]);
  });

  it('test_ef15_sort_is_restored_from_url_on_reload', async () => {
    await open('/patients?order=-balance');
    expect(header('balance').getAttribute('aria-sort')).toBe('descending');
    expect(host.sorts).toEqual([{ field: 'balance', direction: 'desc' }]);
  });

  it('test_ef15_sort_on_an_unsortable_or_unknown_column_is_ignored', async () => {
    await open('/patients?order=file');
    expect(host.sorts).toEqual([null]);
    expect(header('file').hasAttribute('aria-sort')).toBe(false);
  });

  it('test_ef15_page_change_does_not_re_emit_the_same_sort', async () => {
    await open('/patients?order=name');
    await TestBed.inject(Router).navigateByUrl('/patients?order=name&page=2');
    await stable();
    expect(host.sorts).toEqual([{ field: 'name', direction: 'asc' }]);
  });

  it('test_enf18_table_region_is_named_and_reachable_by_keyboard', async () => {
    // axe « scrollable-region-focusable »: a wide table scrolls with the keyboard (WCAG 2.1.1).
    await open();
    const region = query(el(), '[data-testid="list-scroll"]');
    expect(region.getAttribute('role')).toBe('region');
    expect(region.getAttribute('tabindex')).toBe('0');
    expect(region.getAttribute('aria-label')).toBe('Liste des patients');
  });

  it('test_s9_3_cells_are_formatted_by_column_type', async () => {
    await open();
    expect(rows()).toHaveLength(4);
    expect(cell(0, 'name').textContent).toContain('Youssef Amrani');
    expect(cell(0, 'name').textContent).toContain('YA');
    expect(cell(0, 'balance').textContent?.trim()).toBe(`250,00${NBSP}MAD`);
    expect(cell(0, 'balance').classList).toContain('text-right');
    expect(cell(0, 'balance').classList).toContain('font-semibold');
    expect(cell(1, 'balance').classList).not.toContain('font-semibold');
    expect(cell(0, 'nextVisit').textContent?.trim()).toBe('08/12/2026');
    expect(cell(1, 'nextVisit').textContent?.trim()).toBe('—');
    expect(cell(0, 'file').classList).toContain('text-text-muted');
    const badge = query(cell(2, 'status'), '[data-testid="status-badge"]');
    expect(badge.textContent?.trim()).toBe('À suivre');
    expect(badge.getAttribute('data-tone')).toBe('warning');
    expect(badge.className).toContain('bg-warning-tint');
    expect(query(el(), 'caption').textContent?.trim()).toBe('Liste des patients');
  });

  it('test_s9_3_multi_select_emits_bulk_action_with_selected_ids', async () => {
    await open();
    expect(el().querySelector('[data-testid="bulk-bar"]')).toBeNull();
    expect(rowBoxes()[0].getAttribute('aria-label')).toBe(text.selectRow('Youssef Amrani'));

    await click(rowBoxes()[0]);
    await click(rowBoxes()[2]);
    const bar = query(el(), '[data-testid="bulk-bar"]');
    expect(bar.textContent).toContain(text.selected(2));
    expect(selectAll().indeterminate).toBe(true);
    expect(selectAll().checked).toBe(false);
    // Selection is conveyed by the checkbox; plain table rows take no aria-selected.
    expect(rows()[0].hasAttribute('aria-selected')).toBe(false);
    expect(rows()[0].classList).toContain('bg-primary-tint');

    const [exportButton, archiveButton] = [
      ...bar.querySelectorAll<HTMLButtonElement>('[data-testid="bulk-action"]'),
    ];
    expect(archiveButton.className).toContain('bg-danger');
    await click(exportButton);
    expect(host.bulkEvents).toHaveLength(1);
    expect(host.bulkEvents[0].action).toBe('export');
    expect(host.bulkEvents[0].ids).toEqual(['1', '3']);
    expect(host.bulkEvents[0].rows.map((r) => r.name)).toEqual(['Youssef Amrani', 'Omar Idrissi']);

    await click(selectAll());
    expect(selectAll().checked).toBe(true);
    expect(selectAll().indeterminate).toBe(false);
    expect(rowBoxes().every((box) => box.checked)).toBe(true);
    expect(query(el(), '[data-testid="bulk-bar"]').textContent).toContain(text.selected(4));

    await click(selectAll());
    expect(rowBoxes().some((box) => box.checked)).toBe(false);
    expect(el().querySelector('[data-testid="bulk-bar"]')).toBeNull();
  });

  it('test_s9_3_clear_selection_and_new_rows_reset_the_selection', async () => {
    await open();
    await click(rowBoxes()[1]);
    await click(query(el(), '[data-testid="clear-selection"]'));
    expect(el().querySelector('[data-testid="bulk-bar"]')).toBeNull();

    await click(rowBoxes()[1]);
    host.rows.set([...ROWS].reverse()); // next page, new sort or refresh
    await stable();
    expect(el().querySelector('[data-testid="bulk-bar"]')).toBeNull();
    expect(rowBoxes().some((box) => box.checked)).toBe(false);
  });

  it('test_s9_3_no_checkboxes_without_bulk_actions', async () => {
    await open();
    host.bulkActions.set([]);
    await stable();
    expect(el().querySelector('[data-testid="select-all"]')).toBeNull();
    expect(rowBoxes()).toHaveLength(0);
  });

  it('test_s9_3_groups_show_count_and_per_group_totals_and_collapse', async () => {
    await open();
    host.groups.set(
      groupRows(
        ROWS,
        (r) => r.coverage,
        (key) => key,
      ),
    );
    await stable();
    const groupRowsEl = [...el().querySelectorAll<HTMLElement>('[data-testid="group-row"]')];
    expect(groupRowsEl).toHaveLength(2);
    expect(groupRowsEl[0].textContent).toContain('CNSS');
    expect(groupRowsEl[0].textContent).toContain(text.groupCount('3'));
    // The label spans every column before the first summed one (mockup), checkbox included,
    // so each total sits under its own column header.
    expect(query(groupRowsEl[0], 'td').getAttribute('colspan')).toBe('4');
    expect(columnStart(query(groupRowsEl[0], '[data-testid="group-total"]'))).toBe(
      columnStart(header('balance')),
    );
    host.bulkActions.set([]); // no checkbox column
    await stable();
    expect(query(groupRowsEl[0], 'td').getAttribute('colspan')).toBe('3');
    expect(columnStart(query(groupRowsEl[0], '[data-testid="group-total"]'))).toBe(
      columnStart(header('balance')),
    );
    const total = (group: HTMLElement) =>
      query(group, '[data-testid="group-total"]').textContent?.trim();
    expect(total(groupRowsEl[0])).toBe(`450,00${NBSP}MAD`);
    expect(total(groupRowsEl[1])).toBe(`0,00${NBSP}MAD`);
    expect(rows()).toHaveLength(4);

    const toggle = query<HTMLButtonElement>(groupRowsEl[0], '[data-testid="group-toggle"]');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining('Nadia El Fassi')]);
    // Totals still show while the group is collapsed.
    expect(total(groupRowsEl[0])).toBe(`450,00${NBSP}MAD`);

    await click(toggle);
    expect(rows()).toHaveLength(4);
  });

  it('test_s9_3_select_all_and_bulk_actions_only_cover_visible_rows', async () => {
    await open();
    host.groups.set(
      groupRows(
        ROWS,
        (r) => r.coverage,
        (key) => key,
      ),
    );
    await stable();
    // Select a CNSS row, then collapse CNSS: hidden rows leave the selection.
    await click(rowBoxes()[0]);
    const toggle = query<HTMLButtonElement>(el(), '[data-testid="group-toggle"]');
    await click(toggle);
    expect(el().querySelector('[data-testid="bulk-bar"]')).toBeNull();

    await click(selectAll());
    expect(rowBoxes()).toHaveLength(1);
    expect(selectAll().checked).toBe(true);
    expect(query(el(), '[data-testid="bulk-bar"]').textContent).toContain(text.selected(1));
    await click(query(el(), '[data-testid="bulk-action"]'));
    expect(host.bulkEvents[0].ids).toEqual(['4']);

    // Expanding CNSS again shows its rows unselected, so select-all becomes partial.
    await click(toggle);
    expect(selectAll().indeterminate).toBe(true);
    expect(rowBoxes().filter((box) => box.checked)).toHaveLength(1);
  });

  it('test_s9_3_partly_loaded_group_without_aggregate_shows_no_total', async () => {
    await open();
    host.groups.set([{ key: 'none', label: 'Aucune couverture', count: 16, rows: [ROWS[0]] }]);
    await stable();
    const group = query(el(), '[data-testid="group-row"]');
    expect(group.textContent).toContain(text.groupCount('16'));
    expect(group.querySelector('[data-testid="group-total"]')).toBeNull();
    expect(group.textContent).not.toContain('MAD');
  });

  it('test_s9_3_total_of_a_first_summed_column_is_shown', async () => {
    await open();
    const balance = COLUMNS[3];
    host.columns.set([balance, COLUMNS[0]]);
    host.groups.set(
      groupRows(
        ROWS,
        (r) => r.coverage,
        (key) => key,
      ),
    );
    for (const actions of [BULK, []]) {
      host.bulkActions.set(actions);
      await stable();
      const group = query(el(), '[data-testid="group-row"]');
      expect(group.textContent).toContain('CNSS');
      const totalCell = query(group, '[data-testid="group-total"]');
      expect(totalCell.textContent?.trim()).toContain(`450,00${NBSP}MAD`);
      expect(columnStart(totalCell)).toBe(columnStart(header('balance')));
    }
  });

  it('test_s9_3_server_group_aggregates_are_displayed', async () => {
    await open();
    host.groups.set([
      {
        key: 'amo',
        label: 'AMO Tadamon',
        count: 1250,
        rows: [],
        aggregates: { balance: '1200.5' },
      },
    ]);
    await stable();
    const group = query(el(), '[data-testid="group-row"]');
    expect(group.textContent).toContain(text.groupCount(`1${NBSP}250`));
    expect(query(group, '[data-testid="group-total"]').textContent?.trim()).toBe(
      `1${NBSP}200,50${NBSP}MAD`,
    );
  });

  it('test_s9_3_row_click_opens_the_form_but_checkbox_click_does_not', async () => {
    await open();
    await click(rowBoxes()[0]);
    expect(url()).toBe('/patients');
    await click(query(cell(0, 'file').parentElement as HTMLElement, '[data-select-cell]'));
    expect(url()).toBe('/patients');

    const link = query<HTMLAnchorElement>(rows()[1], '[data-testid="row-link"]');
    expect(link.getAttribute('href')).toBe('/patients/2');

    await click(cell(2, 'file'));
    expect(url()).toBe('/patients/3');
  });

  it('test_s9_3_form_link_keeps_its_query_string_and_fragment', async () => {
    await open();
    host.rowLink.set((r: Row) => `/patients/${r.id}?tab=dossier#notes`);
    await stable();
    const link = query<HTMLAnchorElement>(rows()[0], '[data-testid="row-link"]');
    expect(link.getAttribute('href')).toBe('/patients/1?tab=dossier#notes');
    await click(cell(1, 'file'));
    expect(url()).toBe('/patients/2?tab=dossier#notes');
  });

  it('test_s9_3_rows_are_not_clickable_without_a_form_link', async () => {
    await open();
    host.rowLink.set(null);
    await stable();
    expect(el().querySelector('[data-testid="row-link"]')).toBeNull();
    expect(rows()[0].classList).not.toContain('cursor-pointer');
    await click(cell(0, 'file'));
    expect(url()).toBe('/patients');
  });

  it('test_s9_4_skeleton_appears_only_after_300_ms_of_loading', async () => {
    await open();
    vi.useFakeTimers();
    host.loading.set(true);
    harness.detectChanges();
    expect(el().querySelector('[data-testid="skeleton-row"]')).toBeNull();
    expect(rows()).toHaveLength(4); // previous page stays until the skeleton shows
    expect(query(el(), '[data-testid="list-loading"]').textContent).toContain(text.loading);
    expect(el().querySelector('[aria-busy="true"]')).not.toBeNull();

    vi.advanceTimersByTime(SKELETON_DELAY_MS - 1);
    harness.detectChanges();
    expect(el().querySelector('[data-testid="skeleton-row"]')).toBeNull();

    vi.advanceTimersByTime(1);
    harness.detectChanges();
    expect(el().querySelectorAll('[data-testid="skeleton-row"]')).toHaveLength(5);
    expect(rows()).toHaveLength(0);
    expect(selectAll().disabled).toBe(true);

    host.loading.set(false);
    harness.detectChanges();
    expect(el().querySelector('[data-testid="skeleton-row"]')).toBeNull();
    expect(rows()).toHaveLength(4);
  });

  it('test_s9_4_fast_load_never_shows_the_skeleton', async () => {
    await open();
    vi.useFakeTimers();
    host.loading.set(true);
    harness.detectChanges();
    vi.advanceTimersByTime(100);
    host.loading.set(false);
    harness.detectChanges();
    vi.advanceTimersByTime(SKELETON_DELAY_MS);
    harness.detectChanges();
    expect(el().querySelector('[data-testid="skeleton-row"]')).toBeNull();
  });

  it('test_s9_4_error_shows_message_and_retry', async () => {
    await open();
    host.error.set(true);
    await stable();
    const alert = query(el(), '[data-testid="list-error"]');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toContain(text.errorTitle);
    expect(el().querySelector('[data-testid="list-table"]')).toBeNull();
    await click(query(alert, '[data-testid="retry"]'));
    expect(host.retries).toBe(1);
  });

  it('test_s9_4_empty_state_offers_the_create_action', async () => {
    await open();
    host.rows.set([]);
    await stable();
    const empty = query(el(), '[data-testid="list-empty"]');
    expect(empty.textContent).toContain('Aucun patient');
    expect(empty.textContent).toContain('Les patients enregistrés apparaîtront ici.');
    const action = query<HTMLAnchorElement>(empty, '[data-testid="empty-action"]');
    expect(action.tagName).toBe('A');
    expect(action.textContent?.trim()).toBe('Créer le premier patient');
    await click(action);
    expect(url()).toBe('/patients/new');
  });

  it('test_s9_4_empty_state_button_emits_create_and_is_hidden_while_loading', async () => {
    await open();
    host.rows.set([]);
    host.emptyLink.set(null);
    host.loading.set(true);
    await stable();
    expect(el().querySelector('[data-testid="list-empty"]')).toBeNull();

    host.loading.set(false);
    await stable();
    const action = query<HTMLButtonElement>(el(), '[data-testid="empty-action"]');
    expect(action.tagName).toBe('BUTTON');
    await click(action);
    expect(host.creates).toBe(1);
  });
  it('test_s9_3_row_actions_named_and_do_not_open_the_row', async () => {
    const root = await open();
    host.rowActions.set([
      { id: 'preview', label: 'Aperçu', ariaLabel: (r: Row) => `Aperçu de ${r.name}` },
    ]);
    await stable();

    const action = root.querySelector<HTMLButtonElement>('[data-testid="row-action"]');
    expect(action?.getAttribute('aria-label')).toBe('Aperçu de Youssef Amrani');
    expect(root.querySelector('th[data-column="actions"]')?.textContent).toContain('Actions');
    action?.click();
    await stable();

    expect(host.rowEvents).toEqual([{ action: 'preview', row: ROWS[0] }]);
    expect(TestBed.inject(Router).url).toBe('/patients');
  });
});
