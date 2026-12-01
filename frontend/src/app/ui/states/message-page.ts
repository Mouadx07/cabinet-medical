import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { fr } from '../../i18n/fr';

/**
 * Full-page message (404, 403, placeholders): projected icon, heading, text and a link
 * back to the launcher. Tokens only, so it works in light and dark.
 */
@Component({
  selector: 'mc-message-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main
      class="flex items-center justify-center bg-bg px-4 py-12"
      [class.min-h-screen]="fullScreen()"
      [class.flex-1]="!fullScreen()"
    >
      <section
        class="w-full max-w-md rounded-tile border border-border bg-surface p-8 text-center shadow-sm"
        [attr.aria-labelledby]="headingId"
      >
        <div class="mx-auto mb-4 flex justify-center text-primary" aria-hidden="true">
          <ng-content select="[icon]" />
        </div>
        <h1 [id]="headingId" class="text-xl font-semibold text-text">{{ heading() }}</h1>
        <p class="mt-2 text-sm text-text-muted">{{ body() }}</p>
        <ng-content />
        @if (showBackLink()) {
          <a
            routerLink="/"
            class="mt-6 inline-flex h-9 items-center rounded-control bg-primary px-4 text-sm font-medium text-on-primary hover:opacity-90"
            >{{ backLabel }}</a
          >
        }
      </section>
    </main>
  `,
})
export class MessagePage {
  readonly heading = input.required<string>();
  readonly body = input.required<string>();
  readonly showBackLink = input(true);
  /** False inside the app frame (navbar above), which already fills the screen. */
  readonly fullScreen = input(true);

  protected readonly headingId = 'mc-message-page-heading';
  protected readonly backLabel = fr.actions.backToLauncher;
}
