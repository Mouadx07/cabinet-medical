import { DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { Subject, catchError, distinctUntilChanged, from, map, of, switchMap, tap } from 'rxjs';

import { asApiError } from '../../core/http/api-error';

/** One page of a DRF list (25 per page, D-05). */
export interface Page<T> {
  readonly count: number;
  readonly results: readonly T[];
}

/** Every row of a paginated list (small catalogs used in a select: acts, doctors). */
export async function allPages<T>(fetch: (page: number) => Promise<Page<T>>): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; ; page++) {
    const result = await fetch(page);
    rows.push(...result.results);
    if (rows.length >= result.count || result.results.length === 0) {
      return rows;
    }
  }
}

/**
 * State of a list page driven by the control panel: each new query reloads the page from the
 * API, a newer query cancels an older one still pending, « Réessayer » sends the last one
 * again. Call from an injection context (a component field).
 */
export function pagedList<P, T>(fetch: (params: P) => Promise<Page<T>>) {
  const rows = signal<readonly T[]>([]);
  const total = signal<number | null>(null);
  const loading = signal(true);
  const error = signal(false);
  const filtered = signal(false);
  const queries = new Subject<{ params: P; key: string }>();
  let lastParams: P | null = null;
  let retries = 0;

  queries
    .pipe(
      // The control panel emits on every URL change; the same query is loaded once.
      distinctUntilChanged((a, b) => a.key === b.key),
      tap(() => {
        loading.set(true);
        error.set(false);
      }),
      switchMap(({ params }) =>
        from(fetch(params)).pipe(
          map((page) => ({ page })),
          catchError(() => of({ page: null })),
        ),
      ),
      takeUntilDestroyed(inject(DestroyRef)),
    )
    .subscribe(({ page }) => {
      loading.set(false);
      if (page === null) {
        error.set(true);
        rows.set([]);
        return;
      }
      rows.set(page.results);
      total.set(page.count);
    });

  return {
    rows: rows.asReadonly(),
    total: total.asReadonly(),
    loading: loading.asReadonly(),
    error: error.asReadonly(),
    filtered: filtered.asReadonly(),
    /** Loads `params`; `isFiltered` picks the empty state (« aucun résultat » vs CTA). */
    load(params: P, isFiltered: boolean): void {
      lastParams = params;
      filtered.set(isFiltered);
      queries.next({ params, key: JSON.stringify(params) });
    },
    reload(): void {
      if (lastParams !== null) {
        queries.next({ params: lastParams, key: `retry-${++retries}` });
      }
    },
  };
}

/**
 * State of a record page: the record, skeleton and error states, 404 page for an unknown id.
 * Answers of an older load (the id changed meanwhile) are ignored. Call from an injection
 * context.
 */
export function recordState<T>() {
  const router = inject(Router);
  const record = signal<T | null>(null);
  const loading = signal(false);
  const loadError = signal(false);
  let token = 0;

  return {
    record,
    loading: loading.asReadonly(),
    loadError: loadError.asReadonly(),
    /** Fetches the record and hands it to `onLoaded`; 401 is left to the session dialog. */
    async load(fetch: () => Promise<T>, onLoaded: (value: T) => void): Promise<void> {
      const current = ++token;
      loading.set(true);
      loadError.set(false);
      try {
        const value = await fetch();
        if (current === token) {
          record.set(value);
          onLoaded(value);
        }
      } catch (error: unknown) {
        if (current !== token) {
          return;
        }
        const apiError = asApiError(error);
        if (apiError.status === 404) {
          void router.navigateByUrl('/404', { skipLocationChange: true });
        } else if (apiError.status !== 401) {
          loadError.set(true);
        }
      } finally {
        if (current === token) {
          loading.set(false);
        }
      }
    },
  };
}
