import { ControlPanelState } from '../control-panel/control-panel.state';
import {
  NumericValue,
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  sumDecimals,
} from '../format/format';
import { StatusTone } from '../status-badge/status-badge';

/** How a column formats and aligns its values. */
export type ColumnType = 'text' | 'number' | 'money' | 'date' | 'datetime' | 'status';

export interface StatusOption {
  readonly label: string;
  readonly tone: StatusTone;
}

/** One column of a list view: the screen describes its columns, the kit renders them. */
export interface ListColumn<T> {
  /** Stable id; also the sort key written to the URL. */
  readonly key: string;
  readonly label: string;
  /** Default `text`. */
  readonly type?: ColumnType;
  /** Raw value of the cell; default `row[key]`. */
  readonly value?: (row: T) => unknown;
  readonly sortable?: boolean;
  /** API ordering field when it differs from `key` (e.g. `last_name`). */
  readonly sortField?: string;
  /** Sum this `number` / `money` column in each group header. */
  readonly sum?: boolean;
  /** Labels and colours of a `status` column, by raw value. */
  readonly statuses?: Readonly<Record<string, StatusOption>>;
  /** Initials tile before the text (the record's main column). */
  readonly avatar?: boolean;
  /** Secondary information (file numbers…): muted ink, tabular digits. */
  readonly muted?: boolean;
}

export type SortDirection = 'asc' | 'desc';

export interface SortState {
  /** A sortable column's `key`. */
  readonly field: string;
  readonly direction: SortDirection;
}

/** Query-string key of the sort; the control panel owns q / filter / groupby / view / page. */
export const SORT_QUERY_KEY = 'order';

/** Reads `name` / `-name` from the URL; an unknown or unsortable column is ignored. */
export function parseSort<T>(
  param: string | null,
  columns: readonly ListColumn<T>[],
): SortState | null {
  if (!param) {
    return null;
  }
  const descending = param.startsWith('-');
  const field = descending ? param.slice(1) : param;
  const column = columns.find((candidate) => candidate.key === field);
  return column?.sortable ? { field, direction: descending ? 'desc' : 'asc' } : null;
}

/** URL value of a sort (`name` / `-name`), `null` when unsorted. */
export function toSortParam(sort: SortState | null): string | null {
  return sort ? `${sort.direction === 'desc' ? '-' : ''}${sort.field}` : null;
}

/** Header click: a new column sorts ascending, the current column flips direction. */
export function nextSort(current: SortState | null, field: string): SortState {
  return current?.field === field && current.direction === 'asc'
    ? { field, direction: 'desc' }
    : { field, direction: 'asc' };
}

/** API query params of a list page (DRF: `page`, `ordering=-field`; 25 per page, D-05). */
export interface ListQueryParams {
  readonly page: number;
  readonly ordering?: string;
}

/**
 * Server-pagination params from the control panel state and the sort. Filters and search
 * map to each endpoint's own parameters, so the screen adds those.
 */
export function listQueryParams<T>(
  state: Pick<ControlPanelState, 'page'>,
  sort: SortState | null,
  columns: readonly ListColumn<T>[],
): ListQueryParams {
  const column = sort ? columns.find((candidate) => candidate.key === sort.field) : undefined;
  if (!sort || !column?.sortable) {
    return { page: state.page };
  }
  const field = column.sortField ?? column.key;
  return { page: state.page, ordering: `${sort.direction === 'desc' ? '-' : ''}${field}` };
}

export function cellValue<T>(row: T, column: ListColumn<T>): unknown {
  return column.value ? column.value(row) : (row as Record<string, unknown>)[column.key];
}

function asNumeric(value: unknown): NumericValue {
  return typeof value === 'number' || typeof value === 'string' ? value : null;
}

function asDate(value: unknown): string | Date | null {
  return typeof value === 'string' || value instanceof Date ? value : null;
}

/** Display text of a raw value for a column type (dates JJ/MM/AAAA, « 1 250,00 MAD »). */
export function formatValue(
  value: unknown,
  column: Pick<ListColumn<unknown>, 'type' | 'statuses'>,
): string {
  switch (column.type ?? 'text') {
    case 'money':
      return formatMoney(asNumeric(value));
    case 'number':
      return formatNumber(asNumeric(value));
    case 'date':
      return formatDate(asDate(value));
    case 'datetime':
      return formatDateTime(asDate(value));
    case 'status':
      return column.statuses?.[String(value)]?.label ?? (value == null ? '' : String(value));
    default:
      return value == null ? '' : String(value);
  }
}

export function isNumericColumn(column: Pick<ListColumn<unknown>, 'type'>): boolean {
  return column.type === 'money' || column.type === 'number';
}

/** Up to two initials, for the avatar tile (« Youssef Amrani » → « YA »). */
export function initials(text: string): string {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toLocaleUpperCase('fr'))
    .join('');
}

/** One group of a grouped list. */
export interface ListGroup<T> {
  /** Stable id (collapse state survives a reload of the data). */
  readonly key: string;
  readonly label: string;
  /** Records in the group (from the server when the rows are not all loaded). */
  readonly count: number;
  readonly rows: readonly T[];
  /** Server sums by column key; they win over sums of the loaded rows. */
  readonly aggregates?: Readonly<Record<string, NumericValue>>;
}

/**
 * Groups rows by a key, in first-seen order, with the count of each group. Used when the
 * rows of every group are loaded; otherwise the screen builds the groups from the server.
 */
export function groupRows<T>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  labelOf: (key: string, row: T) => string,
): ListGroup<T>[] {
  const groups = new Map<string, { label: string; rows: T[] }>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) {
      group.rows.push(row);
    } else {
      groups.set(key, { label: labelOf(key, row), rows: [row] });
    }
  }
  return [...groups].map(([key, group]) => ({
    key,
    label: group.label,
    count: group.rows.length,
    rows: group.rows,
  }));
}

/**
 * Sum of each summed column for a group, as an exact decimal string: the server aggregate
 * when given, otherwise the sum of its rows when they are all loaded. A total that is
 * not known (group partly loaded, no aggregate) is left out, never guessed.
 */
export function groupTotals<T>(
  group: ListGroup<T>,
  columns: readonly ListColumn<T>[],
): Record<string, string> {
  const totals: Record<string, string> = {};
  for (const column of columns) {
    if (!column.sum || !isNumericColumn(column)) {
      continue;
    }
    const aggregate = group.aggregates?.[column.key];
    if (aggregate !== undefined && aggregate !== null && aggregate !== '') {
      totals[column.key] = sumDecimals([aggregate]);
    } else if (group.rows.length === group.count) {
      totals[column.key] = sumDecimals(group.rows.map((row) => asNumeric(cellValue(row, column))));
    }
    // Otherwise the group is only partly loaded: a sum of its loaded rows would be a wrong
    // figure, so the total stays unknown (blank) until the server provides it.
  }
  return totals;
}
