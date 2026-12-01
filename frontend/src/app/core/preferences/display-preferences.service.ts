import { DOCUMENT, Injectable, inject } from '@angular/core';

/**
 * The only display preferences kept in the browser (the coding conventions §6: theme, collapsed menus,
 * saved filters — never business data). Add a key here before storing anything.
 */
export const DISPLAY_PREFERENCE_KEYS = {
  theme: 'mc.theme',
} as const;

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

  get(preference: DisplayPreference): string | null {
    try {
      return this.storage?.getItem(DISPLAY_PREFERENCE_KEYS[preference]) ?? null;
    } catch {
      return null;
    }
  }

  set(preference: DisplayPreference, value: string): void {
    try {
      this.storage?.setItem(DISPLAY_PREFERENCE_KEYS[preference], value);
    } catch {
      // Storage blocked: the preference applies for this visit only.
    }
  }
}
