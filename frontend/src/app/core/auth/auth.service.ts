import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';

import { Api } from '../api/api';
import { authLogin, authLogout, authRefresh } from '../api/functions';
import { Me, Session } from '../api/models';
import { ApiError, asApiError } from '../http/api-error';
import { silentErrors } from '../http/http-context';
import { AUTH_SYNC, AuthSyncMessage } from './auth-sync';
import { BrowserLocation } from './browser-location';

/**
 * - `unknown`: page just loaded, the refresh cookie has not been tried yet.
 * - `authenticated`: an access token is in memory.
 * - `anonymous`: no session.
 * - `expired`: the session ended under the user's feet (inactivity, refresh refused). The
 *   page stays alive behind the re-login modal so the user's input survives (§9.4).
 */
export type AuthStatus = 'unknown' | 'authenticated' | 'anonymous' | 'expired';

export type RefreshOutcome = 'ok' | 'expired';

export const LOGIN_URL = '/login';
export const CHANGE_PASSWORD_URL = '/changer-mot-de-passe';

/** A token closer than this to its expiry is treated as already expired. */
const TOKEN_MARGIN_MS = 5_000;

interface AuthState {
  readonly status: AuthStatus;
  readonly user: Me | null;
  readonly token: string | null;
  readonly accessExpiresAt: number | null;
}

/**
 * The session of this tab (EF-01 → EF-07, D-17, D-18, D-19). The access token lives in
 * memory only; the refresh token is the httpOnly cookie set by the backend.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(Api);
  private readonly sync = inject(AUTH_SYNC);
  private readonly location = inject(BrowserLocation);

  private readonly state = signal<AuthState>({
    status: 'unknown',
    user: null,
    token: null,
    accessExpiresAt: null,
  });
  private readonly lastSessionAtSignal = signal(0);

  readonly status = computed(() => this.state().status);
  readonly user = computed(() => this.state().user);
  readonly token = computed(() => this.state().token);
  readonly accessExpiresAt = computed(() => this.state().accessExpiresAt);
  /** When the current access token arrived in this tab (ours or a peer's). */
  readonly lastSessionAt = this.lastSessionAtSignal.asReadonly();

  /** Bumped every time a session is applied, to detect a peer refresh while we waited. */
  private sessionSeq = 0;
  private ready: Promise<void> | null = null;
  private refreshInFlight: Promise<RefreshOutcome> | null = null;
  private reauthWaiters: ((ok: boolean) => void)[] = [];
  private leftAfterLogout = false;

  constructor() {
    this.sync.listen((message) => this.onPeerMessage(message));

    // EF-05: if the browser restores this page from its back/forward cache after a
    // logout, reload it so no protected data is shown.
    const onPageShow = (event: PageTransitionEvent): void => {
      if (event.persisted && this.leftAfterLogout) {
        this.location.reload();
      }
    };
    window.addEventListener('pageshow', onPageShow);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('pageshow', onPageShow));
  }

  /** Resolves once the first session check (refresh cookie) of this page is done. */
  whenReady(): Promise<void> {
    if (this.state().status !== 'unknown') {
      return Promise.resolve();
    }
    this.ready ??= this.refresh().then(
      () => undefined,
      () => {
        // Server unreachable: no session can be proven, the login page says why.
        if (this.state().status === 'unknown') {
          this.setAnonymous();
        }
      },
    );
    return this.ready;
  }

  async login(email: string, password: string): Promise<Me> {
    const session = await this.api.invoke(authLogin, { body: { email, password } }, silentErrors());
    this.applySession(session, 'login');
    return session.user;
  }

  /**
   * One refresh at a time in this tab (shared promise) and across tabs (Web Locks, D-18).
   * A tab that waited for the lock while a peer refreshed reuses the peer's token.
   * Rejected by the server → the session is over. Network or server error → rethrown,
   * the session is not killed by an outage.
   */
  refresh(): Promise<RefreshOutcome> {
    this.refreshInFlight ??= this.refreshUnderLock().finally(() => {
      this.refreshInFlight = null;
    });
    return this.refreshInFlight;
  }

  /** User-initiated logout (EF-05): revoke, tell the other tabs, wipe this page. */
  async logout(): Promise<void> {
    await this.revoke();
    this.sync.post({ type: 'logout' });
    this.leave(LOGIN_URL);
  }

  /** Inactivity timeout (EF-04): revoke, keep the page behind the re-login modal. */
  async expire(): Promise<void> {
    if (this.state().status !== 'authenticated') {
      return;
    }
    this.markExpired();
    this.sync.post({ type: 'expired' });
    await this.revoke();
  }

  /** From the session-expired modal: give up the preserved page and log in afresh. */
  switchAccount(): void {
    this.leave(LOGIN_URL);
  }

  /**
   * Called by the interceptor after a 401: refresh once, or, if the session is over,
   * wait until the user logs in again in the modal. True → retry the request.
   */
  async recover(): Promise<boolean> {
    if (this.state().status === 'authenticated' && (await this.refresh()) === 'ok') {
      return true;
    }
    return this.waitForReauthentication();
  }

  waitForReauthentication(): Promise<boolean> {
    const status = this.state().status;
    if (status === 'authenticated') return Promise.resolve(true);
    if (status !== 'expired') return Promise.resolve(false);
    return new Promise((resolve) => this.reauthWaiters.push(resolve));
  }

  /** D-19: the API refused a request until the password is changed. */
  requirePasswordChange(): void {
    this.patchUser({ must_change_password: true });
  }

  passwordChanged(): void {
    this.patchUser({ must_change_password: false });
  }

  private async refreshUnderLock(): Promise<RefreshOutcome> {
    const seqBefore = this.sessionSeq;
    return this.sync.withRefreshLock(async () => {
      if (this.sessionSeq !== seqBefore && this.hasFreshToken()) {
        return 'ok';
      }
      try {
        const session = await this.api.invoke(authRefresh, undefined, silentErrors());
        this.applySession(session, 'refresh');
        return 'ok';
      } catch (error) {
        const apiError = asApiError(error);
        if (apiError.status === 401 || apiError.status === 403) {
          this.onRefreshRefused();
          return 'expired';
        }
        throw apiError;
      }
    });
  }

  private hasFreshToken(): boolean {
    const { token, accessExpiresAt } = this.state();
    return (
      token !== null && accessExpiresAt !== null && accessExpiresAt - TOKEN_MARGIN_MS > Date.now()
    );
  }

  /**
   * `login`: credentials typed in this tab, always accepted. `refresh` / `peer`: the
   * cookie or another tab may belong to an account that logged in elsewhere in this
   * browser; then this tab's page is wiped rather than shown to that account.
   */
  private applySession(session: Session, origin: 'login' | 'refresh' | 'peer'): void {
    const current = this.state();
    const otherUser =
      origin !== 'login' &&
      current.user !== null &&
      current.user.id !== session.user.id &&
      (current.status === 'authenticated' || current.status === 'expired');
    if (otherUser) {
      // Another account took over this browser: never show it the previous user's page.
      this.leave('/');
      return;
    }
    this.sessionSeq += 1;
    this.lastSessionAtSignal.set(Date.now());
    this.state.set({
      status: 'authenticated',
      user: session.user,
      token: session.access,
      accessExpiresAt: Date.parse(session.access_expires_at),
    });
    if (origin !== 'peer') {
      this.sync.post({ type: 'session', session });
    }
    this.settleWaiters(true);
  }

  private onRefreshRefused(): void {
    const status = this.state().status;
    if (status === 'authenticated' || status === 'expired') {
      this.markExpired();
    } else {
      this.setAnonymous();
    }
  }

  private markExpired(): void {
    this.state.update((state) => ({
      status: 'expired',
      user: state.user,
      token: null,
      accessExpiresAt: null,
    }));
  }

  private setAnonymous(): void {
    this.state.set({ status: 'anonymous', user: null, token: null, accessExpiresAt: null });
    this.settleWaiters(false);
  }

  private leave(url: string): void {
    this.setAnonymous();
    this.leftAfterLogout = true;
    this.location.replace(url);
  }

  private async revoke(): Promise<void> {
    try {
      await this.api.invoke(authLogout, undefined, silentErrors());
    } catch {
      // The local session ends anyway; the cookie dies on its own (D-17).
    }
  }

  private settleWaiters(ok: boolean): void {
    const waiters = this.reauthWaiters;
    this.reauthWaiters = [];
    waiters.forEach((resolve) => resolve(ok));
  }

  /** The theme the server now remembers for the signed-in user (EF-72, ThemeService). */
  rememberTheme(theme: Me['theme']): void {
    this.patchUser({ theme });
  }

  private patchUser(patch: Partial<Me>): void {
    this.state.update((state) =>
      state.user ? { ...state, user: { ...state.user, ...patch } } : state,
    );
  }

  private onPeerMessage(message: AuthSyncMessage): void {
    const status = this.state().status;
    switch (message.type) {
      case 'session':
        this.applySession(message.session, 'peer');
        break;
      case 'logout':
        if (status === 'authenticated' || status === 'expired') {
          this.leave(LOGIN_URL);
        }
        break;
      case 'expired':
        if (status === 'authenticated') {
          this.markExpired();
        }
        break;
      case 'activity':
        break;
    }
  }
}

export function isAuthError(error: unknown, status: number, code?: string): error is ApiError {
  return error instanceof ApiError && error.status === status && (!code || error.code === code);
}
