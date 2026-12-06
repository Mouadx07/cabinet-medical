import { DOCUMENT, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';

import { Api, authMePreferencesUpdate } from '../api';
import { ThemeEnum } from '../api/models';
import { AuthService } from '../auth/auth.service';
import { DisplayPreferencesService } from '../preferences/display-preferences.service';

export type Theme = ThemeEnum;

function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark';
}

/**
 * Light / dark theme (EF-72, T-55): the current theme as a signal, applied as data-theme on
 * <html> so the dark tokens of styles/tokens.css take over.
 *
 * The user's choice is remembered on the server (`PATCH /api/auth/me/preferences`), so it
 * follows them from one computer to another and each user of a shared computer gets their
 * own. The last theme shown is also kept as a display preference of this browser, only to
 * paint the login page and the first screen without a flash before the session is known.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly preferences = inject(DisplayPreferencesService);
  private readonly auth = inject(AuthService);
  private readonly api = inject(Api);

  private readonly current = signal<Theme>(this.readStored());
  private readonly savingSignal = signal(false);

  /** The active theme. */
  readonly theme = this.current.asReadonly();
  /** True while the choice is being saved (the toggle is disabled meanwhile). */
  readonly saving = this.savingSignal.asReadonly();

  /** The theme remembered for the signed-in user, once the session is known. */
  private readonly userTheme = computed(() => {
    const theme = this.auth.user()?.theme;
    return isTheme(theme) ? theme : null;
  });

  constructor() {
    this.apply(this.current());
    effect(() => {
      const theme = this.userTheme();
      if (theme !== null) {
        untracked(() => this.show(theme));
      }
    });
  }

  /** Shows `theme` and, when a user is signed in, remembers it for them. */
  async setTheme(theme: Theme): Promise<void> {
    const previous = this.current();
    this.show(theme);
    const user = this.auth.user();
    if (this.auth.status() !== 'authenticated' || !user || user.must_change_password) {
      return;
    }
    this.savingSignal.set(true);
    try {
      const saved = await this.api.invoke(authMePreferencesUpdate, { body: { theme } });
      this.auth.rememberTheme(saved.theme);
    } catch {
      // Not saved (the error interceptor tells the user): show the remembered theme again.
      this.show(previous);
    } finally {
      this.savingSignal.set(false);
    }
  }

  toggle(): Promise<void> {
    return this.setTheme(this.current() === 'dark' ? 'light' : 'dark');
  }

  private show(theme: Theme): void {
    this.current.set(theme);
    this.apply(theme);
    this.preferences.set('theme', theme);
  }

  private apply(theme: Theme): void {
    this.document.documentElement.setAttribute('data-theme', theme);
  }

  private readStored(): Theme {
    const stored = this.preferences.get('theme');
    return isTheme(stored) ? stored : 'light';
  }
}
