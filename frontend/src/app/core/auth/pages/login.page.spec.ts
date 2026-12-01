import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { query } from '../../../testing/dom';
import { fr } from '../../../i18n/fr';
import { authInterceptor } from '../../http/auth.interceptor';
import { errorInterceptor } from '../../http/error.interceptor';
import { AUTH_SYNC } from '../auth-sync';
import { AuthService } from '../auth.service';
import { FakeAuthSyncHub, sessionFor, settle } from '../testing/auth-fakes';
import { LoginPage } from './login.page';

/** Fake temporary password of the tests (low entropy on purpose: no secret here). */
const PROVISIONAL = 'provisoire-provisoire';

const HEALTH_OK = { status: 'ok', database: 'ok', cache: 'ok' };

describe('LoginPage', () => {
  let backend: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        MessageService,
        { provide: AUTH_SYNC, useValue: new FakeAuthSyncHub().tab() },
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  });

  afterEach(() => backend.verify());

  async function render(health: object = HEALTH_OK, status = 200) {
    const fixture = TestBed.createComponent(LoginPage);
    backend.expectOne('/api/health').flush(health, { status, statusText: 'x' });
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const email = query<HTMLInputElement>(page, '#login-email');
    const password = query<HTMLInputElement>(page, '#login-password');
    const submit = query<HTMLButtonElement>(page, 'button[type="submit"]');
    const type = (input: HTMLInputElement, value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new Event('blur'));
    };
    return { fixture, page, email, password, submit, type };
  }

  it('test_enf29_login_shows_no_alert_when_service_is_up', async () => {
    const { page } = await render();

    expect(page.querySelector('h1')?.textContent).toContain(fr.pages.login.heading);
    expect(page.querySelector('[role="alert"]')).toBeNull();
  });

  it('test_enf29_login_warns_when_service_is_down', async () => {
    const { page } = await render({ status: 'error', database: 'down', cache: 'ok' }, 503);

    expect(page.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      fr.pages.login.serviceDown,
    );
  });

  it('test_ef01_valid_credentials_open_the_launcher', async () => {
    const { fixture, email, password, submit, type } = await render();
    type(email, 'medecin@medicab.test');
    type(password, 'motdepasse-solide');

    submit.click();
    fixture.detectChanges();
    expect(submit.disabled).toBe(true);
    expect(submit.textContent).toContain(fr.pages.login.pending);
    const req = backend.expectOne('/api/auth/login');
    expect(req.request.body).toEqual({
      email: 'medecin@medicab.test',
      password: 'motdepasse-solide',
    });
    req.flush(sessionFor());
    await settle();
    await fixture.whenStable();

    expect(navigate).toHaveBeenCalledWith('/');
    expect(TestBed.inject(AuthService).status()).toBe('authenticated');
    expect(submit.disabled).toBe(false);
  });

  it('test_d19_forced_password_change_opens_the_change_page', async () => {
    const { email, password, submit, type } = await render();
    type(email, 'nouveau@medicab.test');
    type(password, PROVISIONAL);

    submit.click();
    backend
      .expectOne('/api/auth/login')
      .flush(sessionFor('SECRETAIRE', { must_change_password: true }));
    await settle();

    expect(navigate).toHaveBeenCalledWith('/changer-mot-de-passe');
  });

  it('test_ef02_invalid_credentials_show_the_single_message', async () => {
    const { fixture, page, email, password, submit, type } = await render();
    type(email, 'inconnu@medicab.test');
    type(password, 'mauvais');

    submit.click();
    backend
      .expectOne('/api/auth/login')
      .flush(
        { code: 'invalid_credentials', message: 'E-mail ou mot de passe incorrect.', fields: {} },
        { status: 401, statusText: 'Unauthorized' },
      );
    await settle();
    await fixture.whenStable();

    expect(page.querySelector('[data-testid="form-error"]')?.textContent?.trim()).toBe(
      'E-mail ou mot de passe incorrect.',
    );
    expect(password.value).toBe('');
    expect(navigate).not.toHaveBeenCalled();
    backend.expectNone('/api/auth/refresh');
  });

  it('test_enf05_throttled_login_shows_the_server_message', async () => {
    const { fixture, page, email, password, submit, type } = await render();
    type(email, 'a@medicab.test');
    type(password, 'x');

    submit.click();
    backend
      .expectOne('/api/auth/login')
      .flush(
        { code: 'throttled', message: 'Trop de tentatives. Réessayez dans une minute.' },
        { status: 429, statusText: 'Too Many Requests' },
      );
    await settle();
    await fixture.whenStable();

    expect(page.querySelector('[data-testid="form-error"]')?.textContent).toContain(
      'Trop de tentatives',
    );
  });

  it('test_ef01_empty_form_shows_errors_and_focuses_the_first_field', async () => {
    const { fixture, page, email, submit } = await render();

    submit.click();
    await fixture.whenStable();
    await settle();

    expect(page.textContent).toContain(fr.validation.required);
    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(email.getAttribute('aria-describedby')).toBe('login-email-error');
    expect(document.activeElement).toBe(email);
    backend.expectNone('/api/auth/login');
  });

  it('test_ef01_malformed_email_is_rejected_on_blur', async () => {
    const { fixture, page, email, type } = await render();

    type(email, 'pas-une-adresse');
    await fixture.whenStable();

    expect(page.textContent).toContain(fr.validation.email);
  });

  it('test_ef01_password_can_be_shown_and_hidden', async () => {
    const { fixture, page, password } = await render();
    const toggle = query<HTMLButtonElement>(page, 'mc-password-input button');

    toggle.click();
    await fixture.whenStable();
    expect(password.type).toBe('text');
    toggle.click();
    await fixture.whenStable();
    expect(password.type).toBe('password');
  });
});
