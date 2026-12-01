import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { AppEntry, appsFor } from '../../core/apps/app-registry';
import { AuthService } from '../../core/auth/auth.service';
import { fr } from '../../i18n/fr';
import { AppIcon } from '../../ui/app-icon/app-icon';
import { BrandLogo } from '../brand/brand-logo';
import { Systray } from '../systray/systray';
import { TodayStrip } from './today-strip';

/** History state set by the navbar search (Ctrl+K placeholder until T-54). */
export const FOCUS_SEARCH_STATE = 'mcFocusSearch';

/** Lower case, without accents: "salle d’attente" matches "Salle d'Attente" and "attente". */
export function normalize(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’']/g, "'").toLowerCase().trim();
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
    target.closest('[role="menu"], [role="dialog"]') !== null
  );
}

/**
 * Home screen (cahier §9.3, D-42): header with the central search and the systray, the
 * "Aujourd’hui" strip, then the grid of the apps the role may open (D-02, D-03). Typing
 * anywhere filters the tiles; Enter opens the first match; arrows move between tiles.
 */
@Component({
  selector: 'mc-launcher-page',
  imports: [RouterLink, AppIcon, BrandLogo, Systray, TodayStrip],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onDocumentKeydown($event)' },
  template: `
    <div class="flex min-h-screen flex-col bg-bg">
      <header class="flex items-center gap-4 px-6 py-3.5 lg:px-8">
        <mc-brand-logo />
        <div
          class="mx-auto flex h-10 min-w-0 flex-[0_1_440px] items-center gap-2.5 rounded-[12px] border border-border bg-surface px-3.5 text-text-muted focus-within:border-primary"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
            class="shrink-0"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <label for="launcher-search" class="sr-only">{{ text.searchLabel }}</label>
          <input
            #search
            id="launcher-search"
            type="search"
            autocomplete="off"
            class="h-full min-w-0 flex-1 border-0 bg-transparent text-sm text-text outline-none placeholder:text-text-muted focus-visible:outline-none"
            [placeholder]="text.searchPlaceholder"
            [value]="query()"
            (input)="query.set(search.value)"
            (keydown)="onSearchKeydown($event)"
          />
          <kbd
            class="shrink-0 rounded-[6px] border border-border px-1.5 text-[11px] whitespace-nowrap"
            aria-hidden="true"
            >{{ text.shortcut }}</kbd
          >
        </div>
        <mc-systray />
      </header>

      <main
        class="mx-auto box-border flex w-full max-w-[1040px] flex-1 flex-col gap-8 px-6 pt-6 pb-14"
      >
        <mc-today-strip />

        <section class="flex flex-col gap-4" aria-labelledby="launcher-apps-heading">
          <h2
            id="launcher-apps-heading"
            class="m-0 text-sm font-bold tracking-[0.8px] text-text-muted uppercase"
          >
            {{ text.heading }}
          </h2>
          @if (visibleApps().length > 0) {
            <nav [attr.aria-label]="text.heading">
              <ul
                class="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(124px,1fr))] gap-x-5 gap-y-7 p-0"
              >
                @for (app of visibleApps(); track app.id; let i = $index) {
                  <li class="flex justify-center">
                    <a
                      #tile
                      class="group flex flex-col items-center gap-2.5 rounded-[12px] text-text focus-visible:outline-none"
                      [routerLink]="app.path"
                      [attr.data-app]="app.id"
                      (keydown)="onTileKeydown($event, i)"
                    >
                      <span
                        class="rounded-launcher-tile outline-offset-[3px] group-focus-visible:outline-3 group-focus-visible:outline-primary"
                      >
                        <mc-app-icon [app]="app" />
                      </span>
                      <span class="text-center text-sm font-medium">{{ app.label }}</span>
                    </a>
                  </li>
                }
              </ul>
            </nav>
          } @else {
            <div
              class="flex flex-col items-start gap-3 rounded-[16px] border border-border bg-surface p-6"
              role="status"
              data-testid="no-match"
            >
              <p class="m-0 text-sm text-text">{{ text.noMatch(query()) }}</p>
              <button
                type="button"
                class="inline-flex h-9 items-center rounded-control border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg"
                (click)="clear()"
              >
                {{ text.clearSearch }}
              </button>
            </div>
          }
        </section>
      </main>
    </div>
  `,
})
export class LauncherPage implements AfterViewInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  private readonly searchInput = viewChild.required<ElementRef<HTMLInputElement>>('search');
  private readonly tiles = viewChildren<ElementRef<HTMLAnchorElement>>('tile');

  protected readonly text = fr.pages.launcher;
  protected readonly query = signal('');

  /** Only the apps the role may open (cahier §9.3, matrix §3.2). */
  protected readonly apps = computed<readonly AppEntry[]>(() => appsFor(this.auth.user()?.role));
  protected readonly visibleApps = computed(() => {
    const query = normalize(this.query());
    return query ? this.apps().filter((app) => normalize(app.label).includes(query)) : this.apps();
  });

  ngAfterViewInit(): void {
    const state: unknown = typeof history === 'undefined' ? null : history.state;
    if (
      state &&
      typeof state === 'object' &&
      (state as Record<string, unknown>)[FOCUS_SEARCH_STATE]
    ) {
      this.focusSearch();
    }
  }

  protected onDocumentKeydown(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      this.focusSearch();
      return;
    }
    const printable = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (printable && !isTypingTarget(event.target) && event.key !== ' ') {
      // Type-to-filter (cahier §9.3): the first key goes to the search field.
      event.preventDefault();
      this.query.update((query) => query + event.key);
      this.focusSearch();
    }
  }

  protected onSearchKeydown(event: KeyboardEvent): void {
    switch (event.key) {
      case 'Enter': {
        const first = this.visibleApps()[0];
        if (first) {
          event.preventDefault();
          void this.router.navigateByUrl(first.path);
        }
        break;
      }
      case 'Escape':
        if (this.query()) {
          event.preventDefault();
          this.clear();
        }
        break;
      case 'ArrowDown':
        event.preventDefault();
        this.focusTile(0);
        break;
    }
  }

  protected onTileKeydown(event: KeyboardEvent, index: number): void {
    const count = this.tiles().length;
    const columns = this.columns();
    let next: number | null = null;
    switch (event.key) {
      case 'ArrowRight':
        next = Math.min(index + 1, count - 1);
        break;
      case 'ArrowLeft':
        next = Math.max(index - 1, 0);
        break;
      case 'ArrowDown':
        next = index + columns < count ? index + columns : index;
        break;
      case 'ArrowUp':
        if (index - columns < 0) {
          event.preventDefault();
          this.focusSearch();
          return;
        }
        next = index - columns;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = count - 1;
        break;
    }
    if (next !== null) {
      event.preventDefault();
      this.focusTile(next);
    }
  }

  protected clear(): void {
    this.query.set('');
    this.focusSearch();
  }

  private focusSearch(): void {
    this.searchInput().nativeElement.focus();
  }

  private focusTile(index: number): void {
    this.tiles()[index]?.nativeElement.focus();
  }

  /** Tiles per row of the auto-fill grid: those on the first tile's line. */
  private columns(): number {
    const tiles = this.tiles().map((tile) => tile.nativeElement);
    if (tiles.length === 0) {
      return 1;
    }
    const top = tiles[0].getBoundingClientRect().top;
    return Math.max(1, tiles.filter((tile) => tile.getBoundingClientRect().top === top).length);
  }
}
