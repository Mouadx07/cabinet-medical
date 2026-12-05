import { Provider } from '@angular/core';

import { DisplayPreferencesService } from '../core/preferences/display-preferences.service';

/**
 * In-memory display preferences for specs: nothing reaches the browser storage, which every
 * spec file of a Vitest worker shares. A spec that switches the theme with the real service
 * would leave « dark » stored for the next ThemeService of the worker.
 */
export function inMemoryPreferences(): Provider {
  const values = new Map<string, string>();
  return {
    provide: DisplayPreferencesService,
    useValue: {
      get: (key: string, scope?: string) => values.get(scope ? `${key}.${scope}` : key) ?? null,
      set: (key: string, value: string, scope?: string) => {
        values.set(scope ? `${key}.${scope}` : key, value);
      },
    },
  };
}
