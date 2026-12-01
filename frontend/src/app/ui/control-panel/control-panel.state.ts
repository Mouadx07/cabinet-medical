import { ParamMap, Params } from '@angular/router';

/** Views a screen may offer in its control panel (cahier §9.3). */
export type ViewMode = 'list' | 'kanban' | 'calendar' | 'graph';

/** A predefined filter. Filters of the same `group` are OR-ed, groups are AND-ed (Odoo). */
export interface FilterOption {
  readonly id: string;
  readonly label: string;
  /** Facet label, e.g. "Statut" → chip "Statut : Actif ou Archivé". */
  readonly group: string;
  /**
   * Single choice inside its group: checking it replaces the group's other filters (for
   * an API that accepts one value per parameter, e.g. the users' role, EF-11).
   */
  readonly exclusive?: boolean;
}

export interface GroupByOption {
  readonly id: string;
  readonly label: string;
}

export interface ControlPanelConfig {
  readonly filters: readonly FilterOption[];
  readonly groupBys: readonly GroupByOption[];
  /** First view = default view. */
  readonly views: readonly ViewMode[];
  /** One free-text term at most: a new term replaces the previous one (single-value API). */
  readonly singleSearch?: boolean;
}

/** Everything the control panel puts in the URL; the screen fetches its data from it. */
export interface ControlPanelState {
  /** Free-text search terms (one facet, OR-ed). */
  readonly search: readonly string[];
  readonly filters: readonly string[];
  /** In pick order: first id = outer group. */
  readonly groupBy: readonly string[];
  readonly view: ViewMode;
  /** 1-based. */
  readonly page: number;
}

/** Query-string keys owned by the control panel. */
export const QUERY_KEYS = {
  search: 'q',
  filters: 'filter',
  groupBy: 'groupby',
  view: 'view',
  page: 'page',
} as const;

export const SEARCH_TERM_MAX_LENGTH = 100;
const MAX_SEARCH_TERMS = 10;

/** Trimmed, length-capped, de-duplicated (case-insensitive) search terms. */
export function cleanTerms(terms: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of terms) {
    const term = raw.trim().slice(0, SEARCH_TERM_MAX_LENGTH);
    const key = term.toLocaleLowerCase('fr');
    if (term && !seen.has(key) && result.length < MAX_SEARCH_TERMS) {
      seen.add(key);
      result.push(term);
    }
  }
  return result;
}

/** Keeps known ids only, once each, in their given order. */
function knownIds(ids: readonly string[], allowed: readonly { id: string }[]): string[] {
  const known = new Set(allowed.map((option) => option.id));
  return [...new Set(ids)].filter((id) => known.has(id));
}

/**
 * Active filters with at most one per exclusive group (the last one wins, as when the
 * user checks a new option of that group).
 */
export function withExclusiveFilters(
  ids: readonly string[],
  options: readonly FilterOption[],
): string[] {
  const byId = new Map(options.map((option) => [option.id, option]));
  const result: string[] = [];
  for (const id of ids) {
    const option = byId.get(id);
    if (option?.exclusive) {
      const siblings = new Set(
        options.filter((other) => other.group === option.group).map((other) => other.id),
      );
      for (let index = result.length - 1; index >= 0; index--) {
        if (siblings.has(result[index])) {
          result.splice(index, 1);
        }
      }
    }
    result.push(id);
  }
  return result;
}

/**
 * Reads the state from the URL. Anything unknown or malformed (edited by hand, stale
 * bookmark) falls back to its default instead of failing.
 */
export function parseControlPanelState(
  params: ParamMap,
  config: ControlPanelConfig,
): ControlPanelState {
  const defaultView = config.views[0] ?? 'list';
  const view = params.get(QUERY_KEYS.view) as ViewMode | null;
  const page = Number(params.get(QUERY_KEYS.page));
  const search = cleanTerms(params.getAll(QUERY_KEYS.search));
  return {
    search: config.singleSearch ? search.slice(-1) : search,
    filters: withExclusiveFilters(
      knownIds(params.getAll(QUERY_KEYS.filters), config.filters),
      config.filters,
    ),
    groupBy: knownIds(params.getAll(QUERY_KEYS.groupBy), config.groupBys),
    view: view && config.views.includes(view) ? view : defaultView,
    page: Number.isSafeInteger(page) && page >= 1 ? page : 1,
  };
}

/**
 * Query params for `router.navigate(..., { queryParamsHandling: 'merge' })`: defaults
 * are `null` so they disappear from the URL.
 */
export function toQueryParams(state: ControlPanelState, config: ControlPanelConfig): Params {
  const listOrNull = (values: readonly string[]) => (values.length > 0 ? [...values] : null);
  return {
    [QUERY_KEYS.search]: listOrNull(state.search),
    [QUERY_KEYS.filters]: listOrNull(state.filters),
    [QUERY_KEYS.groupBy]: listOrNull(state.groupBy),
    [QUERY_KEYS.view]: state.view === (config.views[0] ?? 'list') ? null : state.view,
    [QUERY_KEYS.page]: state.page > 1 ? String(state.page) : null,
  };
}

/** A saved search. Free-text terms are never stored: they may name a patient (the coding conventions §6). */
export interface Favorite {
  readonly name: string;
  readonly filters: readonly string[];
  readonly groupBy: readonly string[];
  readonly view: ViewMode;
}

export const FAVORITE_NAME_MAX_LENGTH = 60;

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/** Parses stored favorites; anything corrupt is dropped (never throws). */
export function parseFavorites(raw: string | null): Favorite[] {
  if (!raw) {
    return [];
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) {
    return [];
  }
  return data.flatMap((item: unknown): Favorite[] => {
    if (typeof item !== 'object' || item === null) {
      return [];
    }
    const { name, filters, groupBy, view } = item as Record<string, unknown>;
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      !isStringArray(filters) ||
      !isStringArray(groupBy) ||
      typeof view !== 'string'
    ) {
      return [];
    }
    return [
      { name: name.slice(0, FAVORITE_NAME_MAX_LENGTH), filters, groupBy, view: view as ViewMode },
    ];
  });
}
