import { DOCUMENT, Injectable, inject, signal } from '@angular/core';

import { DisplayPreferencesService } from '../preferences/display-preferences.service';

export type Theme = 'light' | 'dark';

function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark';
}

/**
 * Theme switch plumbing (T-14, EF-72): the current theme as a signal, applied as
 * data-theme on <html> so the dark tokens of styles/tokens.css take over, and kept as a
 * display preference. Light by default; the user toggle and the dark-mode check arrive
 * with T-55 (D-06), which decides how the choice is remembered per user.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly preferences = inject(DisplayPreferencesService);
  private readonly current = signal<Theme>(this.readStored());

  /** The active theme. */
  readonly theme = this.current.asReadonly();

  constructor() {
    this.apply(this.current());
  }

  setTheme(theme: Theme): void {
    this.current.set(theme);
    this.apply(theme);
    this.preferences.set('theme', theme);
  }

  toggle(): void {
    this.setTheme(this.current() === 'dark' ? 'light' : 'dark');
  }

  private apply(theme: Theme): void {
    this.document.documentElement.setAttribute('data-theme', theme);
  }

  private readStored(): Theme {
    const stored = this.preferences.get('theme');
    return isTheme(stored) ? stored : 'light';
  }
}
