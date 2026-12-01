import { TestBed } from '@angular/core/testing';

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
      providers: [{ provide: DisplayPreferencesService, useValue: preferences }],
    });
    return TestBed.inject(ThemeService);
  }

  beforeEach(() => {
    preferences = new FakePreferences();
    document.documentElement.removeAttribute('data-theme');
  });

  afterEach(() => document.documentElement.removeAttribute('data-theme'));

  it('EF-72 defaults to the light theme on <html> (D-06: no toggle before T-55)', () => {
    const service = create();

    expect(service.theme()).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('EF-72 setTheme applies the dark tokens on <html> and keeps the display preference', () => {
    const service = create();

    service.setTheme('dark');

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

    service.toggle();
    expect(service.theme()).toBe('dark');
    service.toggle();
    expect(service.theme()).toBe('light');
  });

  it('EF-72 ignores an unknown stored value and falls back to light', () => {
    preferences.values.set('theme', 'neon');

    expect(create().theme()).toBe('light');
  });
});
