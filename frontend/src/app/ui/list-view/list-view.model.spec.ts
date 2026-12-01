import {
  ListColumn,
  ListGroup,
  formatValue,
  groupRows,
  groupTotals,
  initials,
  listQueryParams,
  nextSort,
  parseSort,
  toSortParam,
} from './list-view.model';

interface Row {
  readonly id: string;
  readonly name: string;
  readonly coverage: string | null;
  readonly balance: string;
  readonly visits: number;
}

const COLUMNS: ListColumn<Row>[] = [
  { key: 'name', label: 'Patient', sortable: true, sortField: 'last_name' },
  { key: 'coverage', label: 'Couverture' },
  { key: 'balance', label: 'Solde dû', type: 'money', sortable: true, sum: true },
  { key: 'visits', label: 'Visites', type: 'number', sum: true },
];

const ROWS: Row[] = [
  { id: '1', name: 'Youssef Amrani', coverage: 'CNSS', balance: '250.00', visits: 2 },
  { id: '2', name: 'Nadia El Fassi', coverage: 'CNOPS', balance: '0.10', visits: 1 },
  { id: '3', name: 'Omar Idrissi', coverage: 'CNSS', balance: '200.20', visits: 4 },
  { id: '4', name: 'Lina Haddad', coverage: null, balance: '0.20', visits: 0 },
];

describe('list view model (cahier §9.3, EF-15)', () => {
  it('test_ef15_sort_param_parses_known_sortable_columns_only', () => {
    expect(parseSort('name', COLUMNS)).toEqual({ field: 'name', direction: 'asc' });
    expect(parseSort('-balance', COLUMNS)).toEqual({ field: 'balance', direction: 'desc' });
    expect(parseSort('coverage', COLUMNS)).toBeNull(); // not sortable
    expect(parseSort('-unknown', COLUMNS)).toBeNull();
    expect(parseSort(null, COLUMNS)).toBeNull();
    expect(parseSort('', COLUMNS)).toBeNull();
  });

  it('test_ef15_header_click_sorts_ascending_then_toggles', () => {
    const first = nextSort(null, 'name');
    expect(first).toEqual({ field: 'name', direction: 'asc' });
    const second = nextSort(first, 'name');
    expect(second).toEqual({ field: 'name', direction: 'desc' });
    expect(nextSort(second, 'name').direction).toBe('asc');
    expect(nextSort(second, 'balance')).toEqual({ field: 'balance', direction: 'asc' });
    expect(toSortParam(second)).toBe('-name');
    expect(toSortParam(first)).toBe('name');
    expect(toSortParam(null)).toBeNull();
  });

  it('test_ef15_query_params_carry_page_and_ordering', () => {
    expect(listQueryParams({ page: 3 }, null, COLUMNS)).toEqual({ page: 3 });
    expect(listQueryParams({ page: 1 }, { field: 'name', direction: 'desc' }, COLUMNS)).toEqual({
      page: 1,
      ordering: '-last_name',
    });
    expect(listQueryParams({ page: 2 }, { field: 'balance', direction: 'asc' }, COLUMNS)).toEqual({
      page: 2,
      ordering: 'balance',
    });
    // A stale sort on a column that is no longer sortable is dropped.
    expect(listQueryParams({ page: 1 }, { field: 'coverage', direction: 'asc' }, COLUMNS)).toEqual({
      page: 1,
    });
  });

  it('test_s9_3_group_rows_keeps_first_seen_order_and_counts', () => {
    const groups = groupRows(
      ROWS,
      (row) => row.coverage ?? 'none',
      (key) => (key === 'none' ? 'Aucune couverture' : key),
    );
    expect(groups.map((group) => [group.key, group.label, group.count])).toEqual([
      ['CNSS', 'CNSS', 2],
      ['CNOPS', 'CNOPS', 1],
      ['none', 'Aucune couverture', 1],
    ]);
    expect(groups[0].rows.map((row) => row.id)).toEqual(['1', '3']);
  });

  it('test_s9_3_group_totals_are_exact_sums_of_summed_columns', () => {
    const groups = groupRows(
      ROWS,
      (row) => row.coverage ?? 'none',
      (key) => key,
    );
    expect(groupTotals(groups[0], COLUMNS)).toEqual({ balance: '450.20', visits: '6' });
    const all: ListGroup<Row> = { key: 'all', label: 'Tous', count: 4, rows: ROWS };
    // 250.00 + 0.10 + 200.20 + 0.20 without floating-point drift.
    expect(groupTotals(all, COLUMNS)['balance']).toBe('450.50');
  });

  it('test_s9_3_server_aggregates_win_over_loaded_rows', () => {
    const partial: ListGroup<Row> = {
      key: 'CNSS',
      label: 'CNSS',
      count: 16,
      rows: [ROWS[0]],
      aggregates: { balance: '1300.00' },
    };
    // No aggregate for `visits` and only 1 of 16 rows loaded: a partial sum would be a wrong
    // figure, so that total stays unknown (blank cell).
    expect(groupTotals(partial, COLUMNS)).toEqual({ balance: '1300.00' });
    const notLoaded: ListGroup<Row> = { key: 'x', label: 'x', count: 3, rows: [] };
    expect(groupTotals(notLoaded, COLUMNS)).toEqual({});
    const emptyGroup: ListGroup<Row> = { key: 'y', label: 'y', count: 0, rows: [] };
    expect(groupTotals(emptyGroup, COLUMNS)).toEqual({ balance: '0', visits: '0' });
  });

  it('test_s9_5_cells_are_formatted_by_type', () => {
    expect(formatValue('1250', { type: 'money' })).toBe('1 250,00 MAD');
    expect(formatValue('2026-12-08', { type: 'date' })).toBe('08/12/2026');
    expect(
      formatValue('active', {
        type: 'status',
        statuses: { active: { label: 'Actif', tone: 'success' } },
      }),
    ).toBe('Actif');
    expect(formatValue(null, {})).toBe('');
    expect(initials('Youssef  Amrani')).toBe('YA');
    expect(initials('élise')).toBe('É');
  });
});
