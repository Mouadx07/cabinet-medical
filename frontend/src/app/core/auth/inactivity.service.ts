import { DestroyRef, Injectable, effect, inject, signal, untracked } from '@angular/core';

import { AUTH_SYNC } from './auth-sync';
import { AuthService } from './auth.service';

export const WARNING_AFTER_MS = 28 * 60_000;
export const EXPIRE_AFTER_MS = 30 * 60_000;
/** Refresh this long before the access token expires, if the user was active. */
export const KEEP_ALIVE_BEFORE_MS = 60_000;
/** Activity is shared with the other tabs at most this often. */
export const ACTIVITY_BROADCAST_MS = 15_000;

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'] as const;

/**
 * EF-04: logout after 30 min without activity, with a warning 2 min before.
 * Activity in any tab counts for all tabs (D-18), so a user working in one tab is never
 * logged out by another one. While the user is active, the access token is refreshed
 * before it expires, which also slides the 30-min refresh cookie (D-17): a doctor typing
 * a long note without any API call keeps the session.
 */
@Injectable({ providedIn: 'root' })
export class InactivityService {
  private readonly auth = inject(AuthService);
  private readonly sync = inject(AUTH_SYNC);

  private readonly warningSignal = signal(false);
  private readonly secondsLeftSignal = signal(0);
  readonly warningVisible = this.warningSignal.asReadonly();
  readonly secondsLeft = this.secondsLeftSignal.asReadonly();

  private running = false;
  private lastActivityAt = 0;
  private lastBroadcastAt = 0;
  /** Last keep-alive attempt: a failed one is not retried before new activity. */
  private keepAliveTriedAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private countdown: ReturnType<typeof setInterval> | null = null;
  /** Sends the last activity of a throttled burst, so peers never miss its end. */
  private trailingBroadcast: ReturnType<typeof setTimeout> | null = null;
  private readonly onDomActivity = (): void => {
    if (!this.warningSignal()) {
      this.record(Date.now(), true);
    }
  };

  constructor() {
    effect(() => {
      const authenticated = this.auth.status() === 'authenticated';
      this.auth.accessExpiresAt(); // a new token moves the keep-alive deadline
      untracked(() => (authenticated ? this.start() : this.stop()));
    });
    this.sync.listen((message) => {
      if (message.type === 'activity' && this.running) {
        this.record(message.at, false);
      }
    });
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  /** "Rester connecté": counts as activity and slides the server session now. */
  stayConnected(): void {
    this.lastBroadcastAt = 0;
    this.record(Date.now(), true);
    this.auth.refresh().catch(() => undefined);
  }

  logoutNow(): Promise<void> {
    return this.auth.logout();
  }

  private start(): void {
    if (!this.running) {
      this.running = true;
      this.lastActivityAt = Date.now();
      ACTIVITY_EVENTS.forEach((type) =>
        document.addEventListener(type, this.onDomActivity, { passive: true, capture: true }),
      );
    }
    this.schedule();
  }

  private stop(): void {
    if (this.running) {
      ACTIVITY_EVENTS.forEach((type) =>
        document.removeEventListener(type, this.onDomActivity, { capture: true }),
      );
    }
    this.running = false;
    this.clearTimer();
    this.hideWarning();
    if (this.trailingBroadcast !== null) {
      clearTimeout(this.trailingBroadcast);
      this.trailingBroadcast = null;
    }
  }

  private record(at: number, broadcast: boolean): void {
    const wasIdle = this.lastActivityAt <= this.keepAliveBaseline();
    this.lastActivityAt = Math.max(this.lastActivityAt, at);
    if (broadcast) {
      this.share(at);
    }
    if (this.warningSignal()) {
      this.hideWarning();
      this.schedule();
    } else if (wasIdle) {
      // First activity since the last token: the keep-alive deadline becomes relevant.
      this.schedule();
    }
  }

  /**
   * At most one message per ACTIVITY_BROADCAST_MS; activity inside that window is sent
   * at its end (trailing), so another tab learns this tab's last activity within 15 s
   * and never expires the session early.
   */
  private share(at: number): void {
    const wait = this.lastBroadcastAt + ACTIVITY_BROADCAST_MS - at;
    if (wait <= 0) {
      this.lastBroadcastAt = at;
      this.sync.post({ type: 'activity', at });
      return;
    }
    this.trailingBroadcast ??= setTimeout(() => {
      this.trailingBroadcast = null;
      if (this.running) {
        this.lastBroadcastAt = Date.now();
        this.sync.post({ type: 'activity', at: this.lastActivityAt });
      }
    }, wait);
  }

  private keepAliveBaseline(): number {
    return Math.max(this.auth.lastSessionAt(), this.keepAliveTriedAt);
  }

  private keepAliveAt(): number | null {
    const expiresAt = this.auth.accessExpiresAt();
    if (expiresAt === null || this.lastActivityAt <= this.keepAliveBaseline()) {
      return null;
    }
    return expiresAt - KEEP_ALIVE_BEFORE_MS;
  }

  private schedule(): void {
    this.clearTimer();
    if (!this.running) {
      return;
    }
    const deadlines = [this.lastActivityAt + EXPIRE_AFTER_MS];
    if (!this.warningSignal()) {
      deadlines.push(this.lastActivityAt + WARNING_AFTER_MS);
    }
    const keepAlive = this.keepAliveAt();
    if (keepAlive !== null) {
      deadlines.push(keepAlive);
    }
    const delay = Math.max(0, Math.min(...deadlines) - Date.now());
    this.timer = setTimeout(() => this.tick(), delay);
  }

  private tick(): void {
    this.timer = null;
    const now = Date.now();
    if (now >= this.lastActivityAt + EXPIRE_AFTER_MS) {
      this.stop();
      void this.auth.expire();
      return;
    }
    if (now >= this.lastActivityAt + WARNING_AFTER_MS && !this.warningSignal()) {
      this.showWarning();
    }
    const keepAlive = this.keepAliveAt();
    if (keepAlive !== null && now >= keepAlive) {
      // A refused refresh ends the session (AuthService); an outage is not retried
      // before the next activity, but the inactivity deadlines stay armed.
      this.keepAliveTriedAt = now;
      this.auth
        .refresh()
        .catch(() => undefined)
        .finally(() => this.schedule());
    }
    this.schedule();
  }

  private showWarning(): void {
    this.warningSignal.set(true);
    this.updateSecondsLeft();
    this.countdown = setInterval(() => this.updateSecondsLeft(), 1_000);
  }

  private hideWarning(): void {
    if (this.countdown !== null) {
      clearInterval(this.countdown);
      this.countdown = null;
    }
    this.warningSignal.set(false);
  }

  private updateSecondsLeft(): void {
    const left = this.lastActivityAt + EXPIRE_AFTER_MS - Date.now();
    this.secondsLeftSignal.set(Math.max(0, Math.ceil(left / 1_000)));
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
