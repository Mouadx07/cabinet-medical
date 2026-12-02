import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';

import { fr } from '../../i18n/fr';
import { NavbarStatus } from './navbar-status.service';

/**
 * « Mis à jour il y a N s » with a status dot (D-42), ticking every second while shown. Below
 * 1024 px only the dot shows (the text stays for screen readers): the app menus keep the room.
 */
@Component({
  selector: 'mc-freshness-indicator',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (status.freshness(); as freshness) {
      <span
        data-testid="freshness"
        [attr.data-failed]="freshness.failed"
        class="inline-flex items-center gap-1.5 text-12 whitespace-nowrap tabular-nums"
        [class]="freshness.failed ? 'text-warning' : 'text-success'"
      >
        <span
          class="size-2 rounded-full"
          [class]="freshness.failed ? 'bg-warning' : 'bg-success'"
          aria-hidden="true"
        ></span
        ><span class="max-lg:sr-only">{{ label() }}</span>
      </span>
    }
  `,
})
export class FreshnessIndicator {
  protected readonly status = inject(NavbarStatus);
  private readonly now = signal(Date.now());

  protected readonly label = computed(() => {
    const freshness = this.status.freshness();
    if (!freshness) {
      return '';
    }
    const seconds = Math.max(0, Math.floor((this.now() - freshness.updatedAt) / 1000));
    return freshness.failed ? fr.shell.updateFailed(seconds) : fr.shell.updatedAgo(seconds);
  });

  constructor() {
    effect((onCleanup) => {
      if (!this.status.freshness()) {
        return;
      }
      this.now.set(Date.now());
      const timer = setInterval(() => this.now.set(Date.now()), 1000);
      onCleanup(() => clearInterval(timer));
    });
  }
}
