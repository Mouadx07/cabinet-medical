import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EnvironmentInjector, createEnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { authInterceptor } from '../http/auth.interceptor';
import { errorInterceptor } from '../http/error.interceptor';
import { AUTH_SYNC, BrowserAuthSync } from './auth-sync';
import { AuthService } from './auth.service';
import { BrowserLocation } from './browser-location';
import { FakeAuthSyncHub, FakeBrowserLocation, sessionFor, settle } from './testing/auth-fakes';

const REFRESH = '/api/auth/refresh';
const LOGIN = '/api/auth/login';
const LOGOUT = '/api/auth/logout';

interface Tab {
  auth: AuthService;
  location: FakeBrowserLocation;
}

describe('AuthService', () => {
  let backend: HttpTestingController;
  let hub: FakeAuthSyncHub;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        MessageService,
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    hub = new FakeAuthSyncHub();
  });

  afterEach(() => backend.verify());

  /** One browser tab: its own AuthService, sharing the HTTP backend and the hub. */
  function openTab(): Tab {
    const location = new FakeBrowserLocation();
    const injector = createEnvironmentInjector(
      [
        AuthService,
        { provide: AUTH_SYNC, useValue: hub.tab() },
        { provide: BrowserLocation, useValue: location },
      ],
      TestBed.inject(EnvironmentInjector),
    );
    return { auth: injector.get(AuthService), location };
  }

  async function login(tab: Tab, session = sessionFor()): Promise<void> {
    const done = tab.auth.login('medecin@medicab.test', 'motdepasse-solide');
    backend.expectOne(LOGIN).flush(session);
    await done;
  }

  it('test_ef01_login_keeps_the_token_in_memory_only', async () => {
    const tab = openTab();
    const session = sessionFor();
    const stored = vi.spyOn(Storage.prototype, 'setItem');

    await login(tab, session);

    expect(tab.auth.status()).toBe('authenticated');
    expect(tab.auth.token()).toBe(session.access);
    expect(tab.auth.user()?.email).toBe(session.user.email);
    expect(stored).not.toHaveBeenCalled();
    expect(document.cookie).not.toContain(session.access);
  });

  it('test_ef01_login_sends_the_d20_header_and_no_bearer', async () => {
    const tab = openTab();
    const done = tab.auth.login('a@b.ma', 'x');
    const req = backend.expectOne(LOGIN);

    expect(req.request.headers.get('X-Requested-With')).toBe('MediCAB');
    expect(req.request.body).toEqual({ email: 'a@b.ma', password: 'x' });
    req.flush(sessionFor());
    await done;
  });

  it('test_d18_login_in_one_tab_shares_the_session_with_the_others', async () => {
    const first = openTab();
    const second = openTab();

    await login(first);

    expect(second.auth.status()).toBe('authenticated');
    expect(second.auth.token()).toBe(first.auth.token());
  });

  it('test_ef04_two_tabs_refresh_once_in_total', async () => {
    const first = openTab();
    const second = openTab();
    await login(first);

    const firstDone = first.auth.refresh();
    const secondDone = second.auth.refresh();
    await settle();
    const refreshed = sessionFor();
    backend.expectOne(REFRESH).flush(refreshed);

    await expect(firstDone).resolves.toBe('ok');
    await expect(secondDone).resolves.toBe('ok');
    backend.expectNone(REFRESH);
    expect(hub.lockRequests).toBe(2);
    expect(first.auth.token()).toBe(refreshed.access);
    expect(second.auth.token()).toBe(refreshed.access);
  });

  it('test_ef04_concurrent_refreshes_in_one_tab_share_one_request', async () => {
    const tab = openTab();
    await login(tab);

    const all = Promise.all([tab.auth.refresh(), tab.auth.refresh(), tab.auth.refresh()]);
    await settle();
    backend.expectOne(REFRESH).flush(sessionFor());

    await expect(all).resolves.toEqual(['ok', 'ok', 'ok']);
  });

  it('test_ef04_refresh_sends_the_d20_header', async () => {
    const tab = openTab();
    await login(tab);
    const done = tab.auth.refresh();
    await settle();
    const req = backend.expectOne(REFRESH);

    expect(req.request.headers.get('X-Requested-With')).toBe('MediCAB');
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush(sessionFor());
    await done;
  });

  it('test_ef07_restore_without_a_valid_cookie_ends_anonymous', async () => {
    const tab = openTab();
    const ready = tab.auth.whenReady();
    await settle();
    backend
      .expectOne(REFRESH)
      .flush(
        { code: 'session_expired', message: 'Votre session a expiré. Reconnectez-vous.' },
        { status: 401, statusText: 'Unauthorized' },
      );
    await ready;

    expect(tab.auth.status()).toBe('anonymous');
    expect(tab.location.replaced).toEqual([]);
  });

  it('test_ef04_restore_with_the_cookie_resumes_the_session_after_a_reload', async () => {
    const tab = openTab();
    const ready = tab.auth.whenReady();
    await settle();
    backend.expectOne(REFRESH).flush(sessionFor('SECRETAIRE'));
    await ready;

    expect(tab.auth.status()).toBe('authenticated');
    expect(tab.auth.user()?.roles).toEqual(['SECRETAIRE']);
    await tab.auth.whenReady();
    backend.expectNone(REFRESH);
  });

  it('test_ef07_restore_when_the_server_is_unreachable_ends_anonymous', async () => {
    const tab = openTab();
    const ready = tab.auth.whenReady();
    await settle();
    backend.expectOne(REFRESH).error(new ProgressEvent('error'));
    await ready;

    expect(tab.auth.status()).toBe('anonymous');
  });

  it('test_ef04_an_outage_during_refresh_does_not_end_the_session', async () => {
    const tab = openTab();
    await login(tab);
    const done = tab.auth.refresh();
    await settle();
    backend.expectOne(REFRESH).flush(null, { status: 503, statusText: 'Unavailable' });

    await expect(done).rejects.toMatchObject({ status: 503 });
    expect(tab.auth.status()).toBe('authenticated');
  });

  it('test_ef04_refused_refresh_expires_the_session_and_keeps_the_user', async () => {
    const tab = openTab();
    await login(tab);
    const done = tab.auth.refresh();
    await settle();
    backend
      .expectOne(REFRESH)
      .flush(
        { code: 'session_expired', message: 'Votre session a expiré.' },
        { status: 401, statusText: 'Unauthorized' },
      );

    await expect(done).resolves.toBe('expired');
    expect(tab.auth.status()).toBe('expired');
    expect(tab.auth.token()).toBeNull();
    expect(tab.auth.user()?.email).toBe('medecin@medicab.test');
  });

  it('test_d18_logout_in_one_tab_logs_out_all_tabs', async () => {
    const first = openTab();
    const second = openTab();
    await login(first);

    const done = first.auth.logout();
    const req = backend.expectOne(LOGOUT);
    expect(req.request.headers.get('X-Requested-With')).toBe('MediCAB');
    req.flush(null, { status: 204, statusText: 'No Content' });
    await done;

    expect(first.auth.status()).toBe('anonymous');
    expect(second.auth.status()).toBe('anonymous');
    expect(first.location.replaced).toEqual(['/login']);
    expect(second.location.replaced).toEqual(['/login']);
  });

  it('test_ef05_logout_ends_locally_even_if_the_server_fails', async () => {
    const tab = openTab();
    await login(tab);

    const done = tab.auth.logout();
    backend.expectOne(LOGOUT).error(new ProgressEvent('error'));
    await done;

    expect(tab.auth.token()).toBeNull();
    expect(tab.location.replaced).toEqual(['/login']);
  });

  it('test_ef05_page_restored_from_back_forward_cache_after_logout_is_reloaded', async () => {
    const tab = openTab();
    await login(tab);
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(tab.location.reloads).toBe(0);

    const done = tab.auth.logout();
    backend.expectOne(LOGOUT).flush(null, { status: 204, statusText: 'No Content' });
    await done;
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));

    expect(tab.location.reloads).toBe(1);
  });

  it('test_ef04_inactivity_expiry_in_one_tab_expires_every_tab', async () => {
    const first = openTab();
    const second = openTab();
    await login(first);

    const done = first.auth.expire();
    backend.expectOne(LOGOUT).flush(null, { status: 204, statusText: 'No Content' });
    await done;

    expect(first.auth.status()).toBe('expired');
    expect(second.auth.status()).toBe('expired');
    expect(first.location.replaced).toEqual([]);
    expect(second.location.replaced).toEqual([]);
  });

  it('test_ef04_relogin_in_the_expired_window_resumes_waiting_requests', async () => {
    const first = openTab();
    const second = openTab();
    await login(first);
    const expired = first.auth.expire();
    backend.expectOne(LOGOUT).flush(null, { status: 204, statusText: 'No Content' });
    await expired;

    const firstWaiting = first.auth.waitForReauthentication();
    const secondWaiting = second.auth.waitForReauthentication();
    await login(first);

    await expect(firstWaiting).resolves.toBe(true);
    await expect(secondWaiting).resolves.toBe(true);
    expect(second.auth.status()).toBe('authenticated');
  });

  it('test_ef04_leaving_the_expired_window_fails_waiting_requests', async () => {
    const tab = openTab();
    await login(tab);
    const expired = tab.auth.expire();
    backend.expectOne(LOGOUT).flush(null, { status: 204, statusText: 'No Content' });
    await expired;

    const waiting = tab.auth.waitForReauthentication();
    tab.auth.switchAccount();

    await expect(waiting).resolves.toBe(false);
    expect(tab.location.replaced).toEqual(['/login']);
  });

  it('test_d18_a_session_of_another_user_wipes_this_tab', async () => {
    const first = openTab();
    const second = openTab();
    await login(first, sessionFor('MEDECIN'));

    await login(second, sessionFor('SECRETAIRE'));

    expect(first.location.replaced).toEqual(['/']);
    expect(first.auth.status()).toBe('anonymous');
  });

  it('test_d19_password_change_flags_follow_the_api', async () => {
    const tab = openTab();
    await login(tab);

    tab.auth.requirePasswordChange();
    expect(tab.auth.user()?.must_change_password).toBe(true);
    tab.auth.passwordChanged();
    expect(tab.auth.user()?.must_change_password).toBe(false);
  });
});

describe('BrowserAuthSync', () => {
  const realLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');

  afterEach(() => {
    if (realLocks) {
      Object.defineProperty(navigator, 'locks', realLocks);
    } else {
      delete (navigator as { locks?: unknown }).locks;
    }
  });

  it('test_d18_uses_web_locks_when_available', async () => {
    const request = vi.fn((_name: string, task: () => Promise<string>) => task());
    Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true });

    await expect(new BrowserAuthSync().withRefreshLock(async () => 'done')).resolves.toBe('done');
    expect(request).toHaveBeenCalledWith('medicab-auth-refresh', expect.any(Function));
  });

  it('test_d18_works_alone_without_web_locks', async () => {
    Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });

    await expect(new BrowserAuthSync().withRefreshLock(async () => 42)).resolves.toBe(42);
  });

  it('test_d18_broadcasts_to_the_other_tabs', async () => {
    const sender = new BrowserAuthSync();
    const receiver = new BrowserAuthSync();
    const received = new Promise((resolve) => receiver.listen(resolve));

    sender.post({ type: 'logout' });

    await expect(received).resolves.toEqual({ type: 'logout' });
    sender.ngOnDestroy();
    receiver.ngOnDestroy();
  });
});
