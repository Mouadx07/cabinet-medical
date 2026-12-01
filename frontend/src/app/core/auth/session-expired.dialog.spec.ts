import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { Router, provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';
import { providePrimeNG } from 'primeng/config';

import { buttonByText, query, required } from '../../testing/dom';
import { App } from '../../app';
import { fr } from '../../i18n/fr';
import { authInterceptor } from '../http/auth.interceptor';
import { errorInterceptor } from '../http/error.interceptor';
import { AUTH_SYNC } from './auth-sync';
import { AuthService } from './auth.service';
import { BrowserLocation } from './browser-location';
import { FakeAuthSyncHub, FakeBrowserLocation, sessionFor, settle } from './testing/auth-fakes';

@Component({
  selector: 'mc-test-note',
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<label for="note">Note</label><textarea id="note" [formControl]="note"></textarea>`,
})
class NoteForm {
  readonly note = new FormControl('', { nonNullable: true });
}

describe('SessionExpiredDialog (§9.4)', () => {
  let backend: HttpTestingController;
  let auth: AuthService;
  let location: FakeBrowserLocation;
  let fixture: ComponentFixture<App>;
  let element: HTMLElement;

  beforeEach(async () => {
    location = new FakeBrowserLocation();
    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([{ path: 'note', component: NoteForm }]),
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        providePrimeNG({ unstyled: true }),
        MessageService,
        { provide: AUTH_SYNC, useValue: new FakeAuthSyncHub().tab() },
        { provide: BrowserLocation, useValue: location },
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    const done = auth.login('medecin@medicab.test', 'motdepasse-solide');
    backend.expectOne('/api/auth/login').flush(sessionFor());
    await done;

    fixture = TestBed.createComponent(App);
    element = fixture.nativeElement as HTMLElement;
    await TestBed.inject(Router).navigateByUrl('/note');
    await fixture.whenStable();
  });

  afterEach(() => backend.verify());

  function typeNote(text: string): HTMLTextAreaElement {
    const note = query<HTMLTextAreaElement>(element, '#note');
    note.value = text;
    note.dispatchEvent(new Event('input'));
    return note;
  }

  async function expireSession(): Promise<void> {
    const done = auth.expire();
    backend.expectOne('/api/auth/logout').flush(null, { status: 204, statusText: 'No Content' });
    await done;
    await fixture.whenStable();
  }

  function dialog(): HTMLElement | null {
    return element.querySelector('[role="dialog"]');
  }

  it('test_ef04_expired_session_hides_the_page_behind_the_relogin_window', async () => {
    typeNote('Toux sèche depuis 3 jours');
    await expireSession();

    expect(dialog()?.textContent).toContain(fr.pages.sessionExpired.heading);
    expect(element.querySelector('[data-testid="modal-backdrop"]')?.className).toContain('bg-bg');
    const page = query(element, '#note').closest('[inert]');
    expect(page?.getAttribute('aria-hidden')).toBe('true');
    expect(element.querySelector<HTMLInputElement>('#reauth-email')?.value).toBe(
      'medecin@medicab.test',
    );
    expect(element.querySelector<HTMLInputElement>('#reauth-email')?.readOnly).toBe(true);
  });

  it('test_ef04_relogin_keeps_what_the_user_typed', async () => {
    typeNote('Toux sèche depuis 3 jours');
    await expireSession();

    const password = query<HTMLInputElement>(element, '#reauth-password');
    password.value = 'motdepasse-solide';
    password.dispatchEvent(new Event('input'));
    query<HTMLButtonElement>(element, '[role="dialog"] button[type="submit"]').click();
    const req = backend.expectOne('/api/auth/login');
    expect(req.request.body).toEqual({
      email: 'medecin@medicab.test',
      password: 'motdepasse-solide',
    });
    req.flush(sessionFor());
    await settle();
    await fixture.whenStable();

    expect(dialog()).toBeNull();
    expect(element.querySelector('[inert]')).toBeNull();
    expect(element.querySelector<HTMLTextAreaElement>('#note')?.value).toBe(
      'Toux sèche depuis 3 jours',
    );
    expect(auth.status()).toBe('authenticated');
  });

  it('test_ef02_wrong_password_in_the_window_shows_the_error_and_stays_open', async () => {
    await expireSession();

    const password = query<HTMLInputElement>(element, '#reauth-password');
    password.value = 'faux';
    password.dispatchEvent(new Event('input'));
    query<HTMLButtonElement>(element, '[role="dialog"] button[type="submit"]').click();
    backend
      .expectOne('/api/auth/login')
      .flush(
        { code: 'invalid_credentials', message: 'E-mail ou mot de passe incorrect.' },
        { status: 401, statusText: 'Unauthorized' },
      );
    await settle();
    await fixture.whenStable();

    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain(
      'E-mail ou mot de passe incorrect.',
    );
    expect(password.value).toBe('');
  });

  it('test_ef04_empty_password_is_not_sent', async () => {
    await expireSession();

    query<HTMLButtonElement>(element, '[role="dialog"] button[type="submit"]').click();
    await fixture.whenStable();

    expect(dialog()?.textContent).toContain(fr.validation.required);
    backend.expectNone('/api/auth/login');
  });

  it('test_ef07_other_account_leaves_for_the_login_page', async () => {
    await expireSession();

    const other = buttonByText(required(dialog()), fr.pages.sessionExpired.otherAccount);
    other.click();

    expect(location.replaced).toEqual(['/login']);
  });
});
