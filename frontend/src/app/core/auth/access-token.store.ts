import { Injectable, signal } from '@angular/core';

/**
 * Access token kept in memory only (the coding conventions §6, D-17): never in localStorage,
 * sessionStorage or a readable cookie. Login, refresh and cross-tab sync arrive in T-12.
 */
@Injectable({ providedIn: 'root' })
export class AccessTokenStore {
  private readonly tokenSignal = signal<string | null>(null);

  readonly token = this.tokenSignal.asReadonly();

  set(token: string): void {
    this.tokenSignal.set(token);
  }

  clear(): void {
    this.tokenSignal.set(null);
  }
}
