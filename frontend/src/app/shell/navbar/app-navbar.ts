import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { IsActiveMatchOptions, RouterLink, RouterLinkActive } from '@angular/router';

import { AppEntry } from '../../core/apps/app-registry';
import { fr } from '../../i18n/fr';
import { AppIcon } from '../../ui/app-icon/app-icon';
import { CommandPaletteService } from '../command-palette/command-palette.service';
import { Systray } from '../systray/systray';
import { FreshnessIndicator } from './freshness-indicator';

/**
 * Top bar of every app (cahier §9.3, D-42): grid button back to the launcher, tinted app
 * icon + name, the app's menu pills, then search, bell and avatar. The search button opens
 * the Ctrl+K command palette (EF-69), whose shortcut works on every screen.
 */
@Component({
  selector: 'mc-app-navbar',
  imports: [RouterLink, RouterLinkActive, AppIcon, FreshnessIndicator, Systray],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="flex h-14 items-center gap-4 border-b border-border bg-surface px-5">
      <a
        routerLink="/"
        class="grid size-9 shrink-0 place-items-center rounded-control border border-border text-text-muted hover:bg-bg"
        [attr.aria-label]="text.home"
        data-testid="home-button"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <rect x="1" y="1" width="6" height="6" rx="2" />
          <rect x="9" y="1" width="6" height="6" rx="2" />
          <rect x="1" y="9" width="6" height="6" rx="2" />
          <rect x="9" y="9" width="6" height="6" rx="2" />
        </svg>
      </a>
      <span class="flex shrink-0 items-center gap-2.5">
        <mc-app-icon [app]="app()" size="small" />
        <span
          class="font-display text-base font-bold whitespace-nowrap text-text"
          data-testid="app-name"
          >{{ app().label }}</span
        >
      </span>
      @if (app().menus.length > 0) {
        <!-- Many menus on a narrow screen (Paramètres at 768 px): the row scrolls sideways,
             labels never wrap. -->
        <nav
          [attr.aria-label]="menuLabel()"
          data-testid="app-menus"
          class="flex min-w-0 gap-1 overflow-x-auto p-1 text-sm text-text-muted [scrollbar-width:none]"
        >
          @for (menu of app().menus; track menu.path) {
            <a
              [routerLink]="menu.path"
              routerLinkActive="bg-primary-tint font-semibold text-primary"
              [routerLinkActiveOptions]="menu.exact ? exactMatch : subsetMatch"
              ariaCurrentWhenActive="page"
              class="shrink-0 rounded-control px-3 py-[7px] whitespace-nowrap hover:text-text"
              >{{ menu.label }}</a
            >
          }
        </nav>
      }
      <div class="ml-auto flex items-center gap-2.5">
        <mc-freshness-indicator />
        <button
          type="button"
          class="grid size-9 place-items-center rounded-control border border-border bg-surface text-text-muted hover:bg-bg"
          [attr.aria-label]="text.search"
          (click)="openSearch()"
          data-testid="search-button"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        </button>
        <mc-systray size="navbar" />
      </div>
    </header>
  `,
})
export class AppNavbar {
  readonly app = input.required<AppEntry>();

  private readonly palette = inject(CommandPaletteService);

  protected readonly text = fr.shell;
  /** Query strings (search, filters) never change which menu is current. */
  protected readonly exactMatch: IsActiveMatchOptions = {
    paths: 'exact',
    queryParams: 'ignored',
    matrixParams: 'ignored',
    fragment: 'ignored',
  };
  protected readonly subsetMatch: IsActiveMatchOptions = { ...this.exactMatch, paths: 'subset' };
  protected readonly menuLabel = computed(() => fr.shell.appMenu(this.app().label));

  protected openSearch(): void {
    this.palette.open();
  }
}
