import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { settle } from '../auth/testing/auth-fakes';
import { DisplayPreferencesService } from '../preferences/display-preferences.service';
import { ThemeService } from './theme.service';

/** In-memory stand-in for the display preferences (no browser storage in tests). */
class FakePreferences {
  readonly values = new Map<string, string>();
  get(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  set(key: string, value: string): void {
    this.values.set(key, value);
  }
}

describe('ThemeService', () => {
  let preferences: FakePreferences;

  function create(): ThemeService {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...shellProviders(),
        { provide: DisplayPreferencesService, useValue: preferences },
      ],
    });
    return TestBed.inject(ThemeService);
  }

  beforeEach(() => {
    preferences = new FakePreferences();
    document.documentElement.removeAttribute('data-theme');
  });

  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    TestBed.inject(HttpTestingController).verify();
  });

  it('EF-72 defaults to the light theme on <html>', () => {
    const service = create();

    expect(service.theme()).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('EF-72 setTheme applies the dark tokens on <html> and keeps the display preference', () => {
    const service = create();

    void service.setTheme('dark'); // signed out: shown, not sent

    expect(service.theme()).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(preferences.values.get('theme')).toBe('dark');
  });

  it('EF-72 restores the remembered theme at start-up', () => {
    preferences.values.set('theme', 'dark');

    const service = create();

    expect(service.theme()).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('EF-72 toggle switches between light and dark', () => {
    const service = create();

    void service.toggle();
    expect(service.theme()).toBe('dark');
    void service.toggle();
    expect(service.theme()).toBe('light');
  });

  it('EF-72 ignores an unknown stored value and falls back to light', () => {
    preferences.values.set('theme', 'neon');

    expect(create().theme()).toBe('light');
  });

  it('EF-72 applies the theme remembered for the user who signs in', async () => {
    const service = create();

    await signIn('MEDECIN', { theme: 'dark' });
    TestBed.tick();

    expect(service.theme()).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(preferences.values.get('theme')).toBe('dark');
  });

  it('EF-72 a signed-in user’s choice is saved on the server', async () => {
    const service = create();
    const auth = await signIn('SECRETAIRE');
    TestBed.tick();
    const backend = TestBed.inject(HttpTestingController);

    const done = service.setTheme('dark');
    expect(service.saving()).toBe(true);
    const request = backend.expectOne('/api/auth/me/preferences');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ theme: 'dark' });
    request.flush({ theme: 'dark' });
    await done;

    expect(service.saving()).toBe(false);
    expect(auth.user()?.theme).toBe('dark');
    expect(service.theme()).toBe('dark');
  });

  it('EF-72 a failed save shows the remembered theme again', async () => {
    const service = create();
    await signIn('MEDECIN');
    TestBed.tick();

    const done = service.setTheme('dark');
    TestBed.inject(HttpTestingController)
      .expectOne('/api/auth/me/preferences')
      .flush(null, { status: 0, statusText: 'Unknown Error' });
    await done;
    await settle();

    expect(service.theme()).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('D-19 nothing is sent while a password change is forced', async () => {
    const service = create();
    await signIn('MEDECIN', { must_change_password: true });
    TestBed.tick();

    await service.setTheme('dark');

    TestBed.inject(HttpTestingController).expectNone('/api/auth/me/preferences');
    expect(service.theme()).toBe('dark');
  });
});
