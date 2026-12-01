import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';

import { appById } from '../../core/apps/app-registry';
import { AppNavbar } from '../navbar/app-navbar';

/** "patients" for "/apps/patients/123?x=1". */
export function appIdFromUrl(url: string): string | null {
  return /^\/apps\/([^/?#]+)/.exec(url)?.[1] ?? null;
}

/** Frame of every app (`/apps/*`): the navbar of the current app above the routed screen. */
@Component({
  selector: 'mc-app-layout',
  imports: [RouterOutlet, AppNavbar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex min-h-screen flex-col bg-bg">
      @if (app(); as app) {
        <mc-app-navbar [app]="app" />
      }
      <div class="flex flex-1 flex-col">
        <router-outlet />
      </div>
    </div>
  `,
})
export class AppLayout {
  private readonly router = inject(Router);

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  protected readonly app = computed(() => appById(appIdFromUrl(this.url())));
}
