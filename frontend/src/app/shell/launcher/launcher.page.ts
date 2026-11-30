import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

import { APPS } from '../../core/apps/app-registry';
import { fr } from '../../i18n/fr';

/**
 * Placeholder launcher: plain links to the 10 apps. The real launcher (96 px tiles,
 * original icons, dotted background, role filtering, type-to-filter) is T-13.
 */
@Component({
  selector: 'mc-launcher-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="min-h-screen bg-bg px-4 py-10 md:px-8">
      <h1 class="mb-6 text-xl font-semibold text-text">{{ text.heading }}</h1>
      <ul class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        @for (app of apps; track app.id) {
          <li>
            <a
              [routerLink]="app.path"
              class="flex h-24 items-center justify-center rounded-tile border border-border bg-surface p-3 text-center text-sm font-medium text-text shadow-sm hover:border-primary"
              >{{ app.label }}</a
            >
          </li>
        }
      </ul>
    </main>
  `,
})
export class LauncherPage {
  protected readonly apps = APPS;
  protected readonly text = fr.pages.launcher;
}
