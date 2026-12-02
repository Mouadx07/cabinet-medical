import { Injectable, signal } from '@angular/core';

/** Last refresh of a live screen: when its data last arrived, and whether a later try failed. */
export interface Freshness {
  readonly updatedAt: number;
  readonly failed: boolean;
}

/**
 * Feeds the « Mis à jour il y a N s » indicator of the navbar (D-42). A screen that
 * refreshes on a timer (the waiting room, EF-31) reports each load here and clears it when
 * it is left; the navbar shows nothing while it is null.
 */
@Injectable({ providedIn: 'root' })
export class NavbarStatus {
  private readonly state = signal<Freshness | null>(null);
  readonly freshness = this.state.asReadonly();

  updated(at: number = Date.now()): void {
    this.state.set({ updatedAt: at, failed: false });
  }

  /** A refresh failed: the data shown is still the one of `updatedAt`. */
  failed(): void {
    this.state.update((state) => (state ? { ...state, failed: true } : state));
  }

  clear(): void {
    this.state.set(null);
  }
}
