import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { fr } from '../../../i18n/fr';

/** Centered card of the sign-in screens (login, password reset, forced change). */
@Component({
  selector: 'mc-auth-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="flex min-h-screen items-center justify-center bg-bg px-4 py-12">
      <section
        class="w-full max-w-sm rounded-tile border border-border bg-surface p-8 shadow-sm"
        aria-labelledby="mc-auth-heading"
      >
        <p
          class="mb-6 text-center text-xl font-bold tracking-tight text-primary"
          aria-hidden="true"
        >
          {{ brand }}
        </p>
        <h1 id="mc-auth-heading" class="text-lg font-semibold text-text">{{ heading() }}</h1>
        @if (intro()) {
          <p class="mt-1 text-sm text-text-muted">{{ intro() }}</p>
        }
        <div class="mt-6">
          <ng-content />
        </div>
      </section>
    </main>
  `,
})
export class AuthCard {
  readonly heading = input.required<string>();
  readonly intro = input<string | null>(null);

  protected readonly brand = fr.app.name;
}
