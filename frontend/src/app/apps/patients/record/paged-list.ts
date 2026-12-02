import { signal } from '@angular/core';

import { asApiError } from '../../../core/http/api-error';

/** One page of a DRF list (25 per page, D-05). */
export interface Page<T> {
  readonly results: readonly T[];
  readonly next?: string | null;
}

/**
 * Rows of a patient tab loaded page by page (« Afficher plus »): loading / error state for
 * the list view, answers of an older load ignored.
 */
export class PagedList<T> {
  readonly rows = signal<readonly T[]>([]);
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly hasMore = signal(false);
  private page = 0;
  private token = 0;

  constructor(private readonly fetch: (page: number) => Promise<Page<T>>) {}

  /** First page (`more` false) or the next one. */
  async load(more = false): Promise<void> {
    const token = ++this.token;
    const page = more ? this.page + 1 : 1;
    this.loading.set(true);
    this.error.set(false);
    if (!more) this.rows.set([]);
    try {
      const answer = await this.fetch(page);
      if (token !== this.token) return;
      this.page = page;
      this.rows.update((rows) => (more ? [...rows, ...answer.results] : answer.results));
      this.hasMore.set(!!answer.next);
    } catch (error: unknown) {
      if (token === this.token && asApiError(error).status !== 401) this.error.set(true);
    } finally {
      if (token === this.token) this.loading.set(false);
    }
  }
}
