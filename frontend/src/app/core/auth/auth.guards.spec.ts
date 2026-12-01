import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, Routes, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { MessageService } from 'primeng/api';

import { RoleEnum } from '../api/models';
import { APP_IDS } from '../apps/app-registry';
import { authInterceptor } from '../http/auth.interceptor';
import { errorInterceptor } from '../http/error.interceptor';
import { AUTH_SYNC } from './auth-sync';
import { appGuard, authGuard, guestGuard, signedInGuard } from './auth.guards';
import { AuthService } from './auth.service';
import { BrowserLocation } from './browser-location';
import { FakeAuthSyncHub, FakeBrowserLocation, sessionFor, settle } from './testing/auth-fakes';

@Component({
  selector: 'mc-stub',
  template: '{{ name }}',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class Stub {
  protected readonly name = 'page';
}

/** Same guards as app.routes.ts, on stub pages (the wiring itself is in app.routes.spec). */
const routes: Routes = [
  { path: '', pathMatch: 'full', canActivate: [authGuard], component: Stub },
  { path: 'login', canActivate: [guestGuard], component: Stub },
  { path: 'changer-mot-de-passe', canActivate: [signedInGuard], component: Stub },
  { path: 'mot-de-passe-oublie', component: Stub },
  { path: 'reinitialiser-mot-de-passe', component: Stub },
  { path: '403', component: Stub },
  {
    path: 'apps',
    children: APP_IDS.map((id) => ({ path: id, canMatch: [appGuard(id)], component: Stub })),
  },
];

describe('auth guards', () => {
  let backend: HttpTestingController;
  let harness: RouterTestingHarness | null;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        MessageService,
        { provide: AUTH_SYNC, useValue: new FakeAuthSyncHub().tab() },
        { provide: BrowserLocation, useValue: new FakeBrowserLocation() },
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    harness = null;
  });

  afterEach(() => backend.verify());

  /** First navigation of the page: the guard restores the session from the cookie. */
  async function visit(url: string, cookie: RoleEnum | 'none' | 'forced'): Promise<string> {
    harness ??= await RouterTestingHarness.create();
    const navigation = harness.navigateByUrl(url);
    await settle();
    const refresh = backend.match('/api/auth/refresh');
    if (refresh.length > 0) {
      if (cookie === 'none') {
        refresh[0].flush(
          { code: 'session_expired', message: 'Session expirée.' },
          { status: 401, statusText: 'Unauthorized' },
        );
      } else if (cookie === 'forced') {
        refresh[0].flush(sessionFor('SECRETAIRE', { must_change_password: true }));
      } else {
        refresh[0].flush(sessionFor(cookie));
      }
    }
    await navigation;
    return TestBed.inject(Router).url;
  }

  it('test_ef07_guard_redirects_an_anonymous_visitor_of_the_launcher_to_login', async () => {
    expect(await visit('/', 'none')).toBe('/login');
  });

  it('test_ef07_guard_redirects_an_anonymous_visitor_of_an_app_to_login', async () => {
    expect(await visit('/apps/patients', 'none')).toBe('/login');
  });

  it('test_ef07_change_password_page_needs_a_session', async () => {
    expect(await visit('/changer-mot-de-passe', 'none')).toBe('/login');
  });

  it('test_ef04_valid_cookie_opens_the_launcher_after_a_reload', async () => {
    expect(await visit('/', 'MEDECIN')).toBe('/');
  });

  it('test_d01_logged_in_user_on_login_page_goes_to_the_launcher', async () => {
    expect(await visit('/login', 'SECRETAIRE')).toBe('/');
  });

  it('test_d19_forced_password_change_redirects_every_protected_route', async () => {
    expect(await visit('/', 'forced')).toBe('/changer-mot-de-passe');
    expect(await visit('/apps/agenda', 'forced')).toBe('/changer-mot-de-passe');
  });

  it.each([
    ['MEDECIN', '/apps/consultations'],
    ['SECRETAIRE', '/apps/agenda'],
    ['RESPONSABLE', '/apps/settings'],
    ['ADMIN', '/apps/users'],
  ] as const)('test_enf01_role_guard_lets_%s_open_%s', async (role, url) => {
    expect(await visit(url, role)).toBe(url);
  });

  it.each([
    ['SECRETAIRE', '/apps/consultations'],
    ['SECRETAIRE', '/apps/users'],
    ['RESPONSABLE', '/apps/patients'],
    ['ADMIN', '/apps/settings'],
    ['ADMIN', '/apps/patients'],
    ['MEDECIN', '/apps/audit'],
  ] as const)('test_enf01_role_guard_sends_%s_from_%s_to_403', async (role, url) => {
    expect(await visit(url, role)).toBe('/403');
  });

  it('test_ef06_reset_pages_are_public_and_never_touch_the_session', async () => {
    const page = await RouterTestingHarness.create();
    await page.navigateByUrl('/mot-de-passe-oublie');
    await page.navigateByUrl('/reinitialiser-mot-de-passe?uid=abc&token=def');

    expect(TestBed.inject(Router).url).toBe('/reinitialiser-mot-de-passe?uid=abc&token=def');
    backend.expectNone('/api/auth/refresh');
    expect(TestBed.inject(AuthService).status()).toBe('unknown');
  });
});
