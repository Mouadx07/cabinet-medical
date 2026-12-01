import { DOCUMENT, Injectable, inject } from '@angular/core';

/**
 * The only display preferences kept in the browser (the coding conventions §6: theme, collapsed menus,
 * saved filters — never business data). Add a key here before storing anything.
 */
export const DISPLAY_PREFERENCE_KEYS = {
  theme: 'mc.theme',
  /** Saved searches of the control panel (T-15), scoped `<userId>.<screen>`: filters only. */
  favorites: 'mc.favorites',
} as const;

/** Storage key of a preference, optionally scoped (e.g. per user and screen). */
export function preferenceKey(preference: DisplayPreference, scope?: string): string {
  const base = DISPLAY_PREFERENCE_KEYS[preference];
  // The scope is made of ids we own (user UUID, screen key); keep it to safe characters.
  return scope ? `${base}.${scope.replace(/[^\w.-]/g, '_')}` : base;
}

export type DisplayPreference = keyof typeof DISPLAY_PREFERENCE_KEYS;

/**
 * The single place allowed to touch localStorage (scoped ESLint override). Storage may be
 * blocked (private window, policy): reads then return null and writes are ignored, so the
 * app always works without it.
 */
@Injectable({ providedIn: 'root' })
export class DisplayPreferencesService {
  private readonly storage = (() => {
    try {
      return inject(DOCUMENT).defaultView?.localStorage ?? null;
    } catch {
      return null;
    }
  })();

  get(preference: DisplayPreference, scope?: string): string | null {
    try {
      return this.storage?.getItem(preferenceKey(preference, scope)) ?? null;
    } catch {
      return null;
    }
  }

  set(preference: DisplayPreference, value: string, scope?: string): void {
    try {
      this.storage?.setItem(preferenceKey(preference, scope), value);
    } catch {
      // Storage blocked: the preference applies for this visit only.
    }
  }
}
