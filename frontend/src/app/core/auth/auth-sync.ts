import { Injectable, InjectionToken, OnDestroy } from '@angular/core';

import { Session } from '../api/models';

/** Messages exchanged between the tabs of the same browser (D-18). */
export type AuthSyncMessage =
  | { readonly type: 'session'; readonly session: Session }
  | { readonly type: 'logout' }
  | { readonly type: 'expired' }
  | { readonly type: 'activity'; readonly at: number };

/**
 * Cross-tab coordination (D-18): one lock so only one tab refreshes at a time, and one
 * channel to share the new access token, the logout, the expiry and user activity.
 * Behind a token so tests can plug two fake "tabs" into one fake hub.
 */
export interface AuthSync {
  /** Runs `task` while holding the cross-tab refresh lock. */
  withRefreshLock<T>(task: () => Promise<T>): Promise<T>;
  post(message: AuthSyncMessage): void;
  /** Calls `listener` for every message posted by another tab. */
  listen(listener: (message: AuthSyncMessage) => void): void;
}

export const AUTH_SYNC = new InjectionToken<AuthSync>('AUTH_SYNC', {
  providedIn: 'root',
  factory: () => new BrowserAuthSync(),
});

const CHANNEL_NAME = 'medicab-auth';
const LOCK_NAME = 'medicab-auth-refresh';

/**
 * Web Locks + BroadcastChannel. Both exist in every browser we support; when one is
 * missing (old browser, test DOM) the tab simply works alone: the lock becomes a no-op
 * and nothing is broadcast.
 */
@Injectable()
export class BrowserAuthSync implements AuthSync, OnDestroy {
  private readonly channel: BroadcastChannel | null =
    typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL_NAME);

  withRefreshLock<T>(task: () => Promise<T>): Promise<T> {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    if (!locks) {
      return task();
    }
    // The lock is held until the promise returned by `task` settles.
    return locks.request(LOCK_NAME, task) as unknown as Promise<T>;
  }

  post(message: AuthSyncMessage): void {
    this.channel?.postMessage(message);
  }

  listen(listener: (message: AuthSyncMessage) => void): void {
    this.channel?.addEventListener('message', (event: MessageEvent<AuthSyncMessage>) =>
      listener(event.data),
    );
  }

  ngOnDestroy(): void {
    this.channel?.close();
  }
}
