import { Injectable, computed, effect, inject, signal } from '@angular/core';

import { Api, notificationsList } from '../../core/api';
import { Notification } from '../../core/api/models';
import { AuthService } from '../../core/auth/auth.service';
import { silentErrors } from '../../core/http/http-context';

/** D-04: the bell is polled, no real-time push in Lot 1. */
export const NOTIFICATIONS_POLL_MS = 30_000;

/**
 * Systray bell (D-04): `GET /api/notifications` now and every 30 s while a session is
 * open (and no password change is pending, D-19). Errors are silent: the bell keeps the
 * last counts rather than showing a toast every 30 s.
 */
@Injectable({ providedIn: 'root' })
export class NotificationsService {
  private readonly api = inject(Api);
  private readonly auth = inject(AuthService);

  private readonly itemsSignal = signal<readonly Notification[]>([]);
  private readonly totalSignal = signal(0);

  readonly items = this.itemsSignal.asReadonly();
  readonly total = this.totalSignal.asReadonly();

  /** The user the bell polls for; null when it must not poll. Keyed on the id so that a
   * change of another field of the user (the theme, EF-72) does not restart the polling. */
  private readonly pollingFor = computed(() => {
    const user = this.auth.user();
    return this.auth.status() === 'authenticated' && user && !user.must_change_password
      ? user.id
      : null;
  });

  constructor() {
    effect((onCleanup) => {
      if (this.pollingFor() === null) {
        this.itemsSignal.set([]);
        this.totalSignal.set(0);
        return;
      }
      void this.refresh();
      const timer = setInterval(() => void this.refresh(), NOTIFICATIONS_POLL_MS);
      onCleanup(() => clearInterval(timer));
    });
  }

  async refresh(): Promise<void> {
    try {
      const body = await this.api.invoke(notificationsList, undefined, silentErrors());
      this.itemsSignal.set(body.items);
      this.totalSignal.set(body.total);
    } catch {
      // Keep the last known counts; the next poll tries again.
    }
  }
}
