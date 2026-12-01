import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { buttonByText, query } from '../../../testing/dom';
import { fr } from '../../../i18n/fr';
import { authInterceptor } from '../../http/auth.interceptor';
import { errorInterceptor } from '../../http/error.interceptor';
import { NotificationService } from '../../notifications/notification.service';
import { AUTH_SYNC } from '../auth-sync';
import { AuthService } from '../auth.service';
import { BrowserLocation } from '../browser-location';
import { FakeAuthSyncHub, FakeBrowserLocation, sessionFor, settle } from '../testing/auth-fakes';
import { ChangePasswordPage } from './change-password.page';
import { ForgotPasswordPage } from './forgot-password.page';
import { ResetPasswordPage } from './reset-password.page';

/** Fake temporary password of the tests (low entropy on purpose: no secret here). */
const PROVISIONAL = 'provisoire-provisoire';

const STRONG = 'une-phrase-de-passe-solide';

function setup(query: Record<string, string> = {}) {
  const location = new FakeBrowserLocation();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
      provideHttpClientTesting(),
      MessageService,
      { provide: AUTH_SYNC, useValue: new FakeAuthSyncHub().tab() },
      { provide: BrowserLocation, useValue: location },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { queryParamMap: convertToParamMap(query) } },
      },
    ],
  });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const success = vi.spyOn(TestBed.inject(NotificationService), 'success');
  return { backend: TestBed.inject(HttpTestingController), navigate, success, location };
}

async function render<T>(component: Type<T>) {
  const fixture: ComponentFixture<T> = TestBed.createComponent(component);
  await fixture.whenStable();
  const page = fixture.nativeElement as HTMLElement;
  const type = (selector: string, value: string) => {
    const input = query<HTMLInputElement>(page, selector);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
  };
  const submit = async () => {
    query<HTMLButtonElement>(page, 'button[type="submit"]').click();
    await fixture.whenStable();
  };
  const done = async () => {
    await settle();
    await fixture.whenStable();
  };
  return { fixture, page, type, submit, done };
}

describe('ForgotPasswordPage (EF-06)', () => {
  it('test_ef06_request_shows_the_same_answer_whatever_the_email', async () => {
    const { backend } = setup();
    const { page, type, submit, done } = await render(ForgotPasswordPage);

    type('#forgot-email', 'inconnu@medicab.test');
    await submit();
    expect(page.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    const req = backend.expectOne('/api/auth/password-reset');
    expect(req.request.body).toEqual({ email: 'inconnu@medicab.test' });
    req.flush(null, { status: 202, statusText: 'Accepted' });
    await done();

    expect(page.querySelector('[role="status"]')?.textContent?.trim()).toBe(
      fr.pages.forgotPassword.sent,
    );
    backend.verify();
  });

  it('test_ef06_invalid_email_is_not_sent_and_gets_focus', async () => {
    const { backend } = setup();
    const { page, type, submit } = await render(ForgotPasswordPage);

    type('#forgot-email', 'pas-une-adresse');
    await submit();
    await settle();

    expect(page.textContent).toContain(fr.validation.email);
    expect(document.activeElement?.id).toBe('forgot-email');
    backend.expectNone('/api/auth/password-reset');
  });

  it('test_ef06_server_error_is_shown_without_revealing_accounts', async () => {
    const { backend } = setup();
    const { page, type, submit, done } = await render(ForgotPasswordPage);

    type('#forgot-email', 'a@medicab.test');
    await submit();
    backend.expectOne('/api/auth/password-reset').flush(null, { status: 500, statusText: 'x' });
    await done();

    expect(page.querySelector('[role="alert"]')?.textContent?.trim()).toBe(fr.errors.server_error);
    expect(page.querySelector('[role="status"]')).toBeNull();
  });
});

describe('ResetPasswordPage (EF-06)', () => {
  it('test_ef06_new_password_from_the_link_then_login_page', async () => {
    const { backend, navigate, success } = setup({ uid: 'dWlk', token: 'tok-123' });
    const { type, submit, done } = await render(ResetPasswordPage);

    type('#reset-new', STRONG);
    type('#reset-confirm', STRONG);
    await submit();
    const req = backend.expectOne('/api/auth/password-reset/confirm');
    expect(req.request.body).toEqual({ uid: 'dWlk', token: 'tok-123', new_password: STRONG });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await done();

    expect(success).toHaveBeenCalledWith(fr.pages.resetPassword.success);
    expect(navigate).toHaveBeenCalledWith('/login', { replaceUrl: true });
  });

  it('test_ef06_used_or_expired_link_offers_a_new_one', async () => {
    const { backend } = setup({ uid: 'dWlk', token: 'used' });
    const { page, type, submit, done } = await render(ResetPasswordPage);

    type('#reset-new', STRONG);
    type('#reset-confirm', STRONG);
    await submit();
    backend
      .expectOne('/api/auth/password-reset/confirm')
      .flush(
        { code: 'invalid_reset_token', message: 'Lien invalide.', fields: {} },
        { status: 400, statusText: 'Bad Request' },
      );
    await done();

    expect(page.querySelector('[data-testid="invalid-link"]')).not.toBeNull();
    expect(page.querySelector('a[href="/mot-de-passe-oublie"]')).not.toBeNull();
  });

  it('test_ef06_link_without_token_is_invalid_at_once', async () => {
    setup();
    const { page } = await render(ResetPasswordPage);

    expect(page.querySelector('[data-testid="invalid-link"]')?.textContent?.trim()).toBe(
      fr.pages.resetPassword.invalidLink,
    );
    expect(page.querySelector('form')).toBeNull();
  });

  it('test_rg03_short_or_mismatched_passwords_are_refused_locally', async () => {
    const { backend } = setup({ uid: 'dWlk', token: 'tok' });
    const { page, type, submit } = await render(ResetPasswordPage);

    type('#reset-new', 'court');
    type('#reset-confirm', 'autre');
    await submit();

    expect(page.textContent).toContain(fr.validation.minLength(12));
    expect(page.textContent).toContain(fr.validation.passwordMismatch);
    backend.expectNone('/api/auth/password-reset/confirm');
  });

  it('test_rg03_policy_error_from_the_api_shows_under_the_field', async () => {
    const { backend } = setup({ uid: 'dWlk', token: 'tok' });
    const { page, type, submit, done } = await render(ResetPasswordPage);

    type('#reset-new', 'motdepasse123');
    type('#reset-confirm', 'motdepasse123');
    await submit();
    backend.expectOne('/api/auth/password-reset/confirm').flush(
      {
        code: 'validation_error',
        message: 'Invalide.',
        fields: { new_password: ['Ce mot de passe est trop courant.'] },
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await done();

    expect(page.querySelector('#reset-new-error')?.textContent).toContain('trop courant');
    expect(page.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('ChangePasswordPage (D-19)', () => {
  async function signIn(mustChange: boolean): Promise<void> {
    const auth = TestBed.inject(AuthService);
    const done = auth.login('secretaire@medicab.test', PROVISIONAL);
    TestBed.inject(HttpTestingController)
      .expectOne('/api/auth/login')
      .flush(sessionFor('SECRETAIRE', { must_change_password: mustChange }));
    await done;
  }

  it('test_d19_forced_change_clears_the_flag_and_opens_the_launcher', async () => {
    const { backend, navigate, success } = setup();
    await signIn(true);
    const { page, type, submit, done } = await render(ChangePasswordPage);
    expect(page.textContent).toContain(fr.pages.changePassword.forcedIntro);

    type('#change-current', PROVISIONAL);
    type('#change-new', STRONG);
    type('#change-confirm', STRONG);
    await submit();
    const req = backend.expectOne('/api/auth/change-password');
    expect(req.request.body).toEqual({
      current_password: PROVISIONAL,
      new_password: STRONG,
    });
    expect(req.request.headers.get('Authorization')).toMatch(/^Bearer /);
    req.flush(null, { status: 204, statusText: 'No Content' });
    await done();

    expect(TestBed.inject(AuthService).user()?.must_change_password).toBe(false);
    expect(success).toHaveBeenCalledWith(fr.pages.changePassword.success);
    expect(navigate).toHaveBeenCalledWith('/', { replaceUrl: true });
  });

  it('test_d19_wrong_current_password_shows_under_its_field', async () => {
    const { backend, navigate } = setup();
    await signIn(true);
    const { page, type, submit, done } = await render(ChangePasswordPage);

    type('#change-current', 'faux');
    type('#change-new', STRONG);
    type('#change-confirm', STRONG);
    await submit();
    backend.expectOne('/api/auth/change-password').flush(
      {
        code: 'validation_error',
        message: 'Invalide.',
        fields: { current_password: ['Le mot de passe actuel est incorrect.'] },
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await done();

    expect(page.querySelector('#change-current-error')?.textContent).toContain('incorrect');
    expect(document.activeElement?.id).toBe('change-current');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('test_d19_voluntary_change_uses_the_neutral_intro', async () => {
    setup();
    await signIn(false);
    const { page } = await render(ChangePasswordPage);

    expect(page.textContent).toContain(fr.pages.changePassword.intro);
    expect(page.textContent).not.toContain(fr.pages.changePassword.forcedIntro);
  });

  it('test_ef05_logout_from_the_forced_change_page', async () => {
    const { backend, location } = setup();
    await signIn(true);
    const { page, done } = await render(ChangePasswordPage);

    const logout = buttonByText(page, fr.pages.changePassword.logout);
    logout.click();
    backend.expectOne('/api/auth/logout').flush(null, { status: 204, statusText: 'No Content' });
    await done();

    expect(location.replaced).toEqual(['/login']);
  });
});
