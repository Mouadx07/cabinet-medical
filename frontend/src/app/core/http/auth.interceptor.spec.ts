import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';
import { firstValueFrom } from 'rxjs';

import { AUTH_SYNC } from '../auth/auth-sync';
import { AuthService } from '../auth/auth.service';
import { BrowserLocation } from '../auth/browser-location';
import {
  FakeAuthSyncHub,
  FakeBrowserLocation,
  sessionFor,
  settle,
} from '../auth/testing/auth-fakes';
import { ApiError } from './api-error';
import { authInterceptor } from './auth.interceptor';
import { errorInterceptor } from './error.interceptor';

const UNAUTHORIZED = { status: 401, statusText: 'Unauthorized' };
const EXPIRED_BODY = { code: 'not_authenticated', message: 'Votre session a expiré.' };

describe('authInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let auth: AuthService;
  let location: FakeBrowserLocation;

  beforeEach(() => {
    location = new FakeBrowserLocation();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        MessageService,
        { provide: AUTH_SYNC, useValue: new FakeAuthSyncHub().tab() },
        { provide: BrowserLocation, useValue: location },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
  });

  afterEach(() => backend.verify());

  async function signIn(session = sessionFor()): Promise<string> {
    const done = auth.login('medecin@medicab.test', 'motdepasse-solide');
    backend.expectOne('/api/auth/login').flush(session);
    await done;
    return session.access;
  }

  it('test_enf01_adds_the_bearer_token_and_d20_header_to_api_requests', async () => {
    const token = await signIn();
    http.get('/api/patients').subscribe();

    const req = backend.expectOne('/api/patients');
    expect(req.request.headers.get('Authorization')).toBe(`Bearer ${token}`);
    expect(req.request.headers.get('X-Requested-With')).toBe('MediCAB');
    req.flush([]);
  });

  it('test_enf01_sends_no_authorization_header_without_a_session', () => {
    http.get('/api/health').subscribe();

    const req = backend.expectOne('/api/health');
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush({});
  });

  it('test_enf01_never_sends_the_token_to_another_origin', async () => {
    await signIn();
    http.get('https://evil.example.com/api/patients').subscribe();
    http.get('/assets/app-icons/patients.svg').subscribe();

    const external = backend.expectOne('https://evil.example.com/api/patients');
    const asset = backend.expectOne('/assets/app-icons/patients.svg');
    expect(external.request.headers.has('Authorization')).toBe(false);
    expect(external.request.headers.has('X-Requested-With')).toBe(false);
    expect(asset.request.headers.has('Authorization')).toBe(false);
    external.flush({});
    asset.flush('');
  });

  it('test_ef04_interceptor_refreshes_once_and_retries_concurrent_requests', async () => {
    await signIn();
    const first = firstValueFrom(http.get('/api/patients'));
    const second = firstValueFrom(http.get('/api/agenda'));
    backend.expectOne('/api/patients').flush(EXPIRED_BODY, UNAUTHORIZED);
    backend.expectOne('/api/agenda').flush(EXPIRED_BODY, UNAUTHORIZED);
    await settle();

    const renewed = sessionFor();
    backend.expectOne('/api/auth/refresh').flush(renewed);
    await settle();
    const retriedPatients = backend.expectOne('/api/patients');
    const retriedAgenda = backend.expectOne('/api/agenda');
    expect(retriedPatients.request.headers.get('Authorization')).toBe(`Bearer ${renewed.access}`);
    retriedPatients.flush(['p']);
    retriedAgenda.flush(['a']);

    await expect(first).resolves.toEqual(['p']);
    await expect(second).resolves.toEqual(['a']);
  });

  it('test_ef07_interceptor_refreshes_once_then_logs_out', async () => {
    await signIn();
    const result = firstValueFrom(http.get('/api/patients'));
    backend.expectOne('/api/patients').flush(EXPIRED_BODY, UNAUTHORIZED);
    await settle();
    backend.expectOne('/api/auth/refresh').flush(EXPIRED_BODY, UNAUTHORIZED);
    await settle();

    // Session over: token gone, re-login window shown, no second refresh, no retry.
    backend.expectNone('/api/auth/refresh');
    backend.expectNone('/api/patients');
    expect(auth.token()).toBeNull();
    expect(auth.status()).toBe('expired');

    // The user leaves the window: the request fails with the 401.
    auth.switchAccount();
    await expect(result).rejects.toMatchObject({ status: 401 });
    expect(location.replaced).toEqual(['/login']);
  });

  it('test_ef04_request_waiting_on_expired_session_is_retried_after_relogin', async () => {
    await signIn();
    const result = firstValueFrom(http.get('/api/patients'));
    backend.expectOne('/api/patients').flush(EXPIRED_BODY, UNAUTHORIZED);
    await settle();
    backend.expectOne('/api/auth/refresh').flush(EXPIRED_BODY, UNAUTHORIZED);
    await settle();

    const renewed = sessionFor();
    await signIn(renewed);
    await settle();
    const retried = backend.expectOne('/api/patients');
    expect(retried.request.headers.get('Authorization')).toBe(`Bearer ${renewed.access}`);
    retried.flush(['saved']);

    await expect(result).resolves.toEqual(['saved']);
  });

  it('test_ef02_login_401_is_never_refreshed', async () => {
    const result = auth.login('x@y.ma', 'faux');
    backend
      .expectOne('/api/auth/login')
      .flush(
        { code: 'invalid_credentials', message: 'E-mail ou mot de passe incorrect.' },
        UNAUTHORIZED,
      );

    await expect(result).rejects.toBeInstanceOf(ApiError);
    await settle();
    backend.expectNone('/api/auth/refresh');
  });

  it('test_ef04_a_retried_request_failing_again_is_not_refreshed_twice', async () => {
    await signIn();
    const result = firstValueFrom(http.get('/api/patients'));
    backend.expectOne('/api/patients').flush(EXPIRED_BODY, UNAUTHORIZED);
    await settle();
    backend.expectOne('/api/auth/refresh').flush(sessionFor());
    await settle();
    backend.expectOne('/api/patients').flush(EXPIRED_BODY, UNAUTHORIZED);

    await expect(result).rejects.toMatchObject({ status: 401 });
    await settle();
    backend.expectNone('/api/auth/refresh');
  });

  it('test_d19_password_change_required_redirects_to_the_change_page', async () => {
    await signIn();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const result = firstValueFrom(http.get('/api/patients'));
    backend
      .expectOne('/api/patients')
      .flush(
        { code: 'password_change_required', message: 'Changez votre mot de passe.' },
        { status: 403, statusText: 'Forbidden' },
      );

    await expect(result).rejects.toMatchObject({ code: 'password_change_required' });
    expect(navigate).toHaveBeenCalledWith('/changer-mot-de-passe');
    expect(auth.user()?.must_change_password).toBe(true);
  });

  it('test_enf10_other_errors_pass_through_untouched', async () => {
    await signIn();
    const result = firstValueFrom(http.get('/api/patients'));
    backend
      .expectOne('/api/patients')
      .flush(
        { code: 'permission_denied', message: 'Refusé.' },
        { status: 403, statusText: 'Forbidden' },
      );

    await expect(result).rejects.toMatchObject({ code: 'permission_denied' });
    backend.expectNone('/api/auth/refresh');
  });
});
