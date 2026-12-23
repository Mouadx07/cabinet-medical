import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import { filter } from 'rxjs';

import { Api, searchList } from '../../core/api';
import { AuthService } from '../../core/auth/auth.service';
import { InactivityService } from '../../core/auth/inactivity.service';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { LINK_CLASS, SECONDARY_BUTTON_CLASS } from '../../ui/buttons/button-classes';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import { SKELETON_DELAY_MS } from '../../ui/states/loading';
import {
  PaletteItem,
  SEARCH_DEBOUNCE_MS,
  SEARCH_MAX_LENGTH,
  SEARCH_MIN_LENGTH,
  canSearchData,
  dataItems,
  groupItems,
  screenItems,
} from './command-palette.model';
import { CommandPaletteService } from './command-palette.service';

type DataState = 'idle' | 'loading' | 'done' | 'error';

/**
 * Ctrl+K command palette (EF-69, T-54, docs/ui-identity.md « Central search »): one field
 * that finds the app screens the role may open and, through `GET /api/search`, the patients,
 * appointments and invoices the role may read (§3.2; never clinical data). Keyboard first:
 * a combobox with its listbox (↑ ↓ Début Fin, Entrée opens, Échap closes and gives the focus
 * back, through the dialog's focus trap). Mounted once at the root; opened by Ctrl+K (⌘K)
 * anywhere in a session, or by the navbar search button.
 */
@Component({
  selector: 'mc-command-palette',
  imports: [ModalDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onDocumentKeydown($event)' },
  template: `
    <mc-modal-dialog
      [open]="isOpen()"
      [heading]="text.heading"
      [dismissible]="true"
      [wide]="true"
      (dismissed)="dismiss()"
    >
      <p body>{{ text.hint }}</p>
      <div data-testid="command-palette">
        <label for="palette-input" class="sr-only">{{ text.inputLabel }}</label>
        <div
          class="flex h-11 items-center gap-2.5 rounded-control border border-border-strong bg-surface px-3.5 text-text-muted focus-within:border-primary"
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
          <input
            #input
            id="palette-input"
            type="text"
            role="combobox"
            autocomplete="off"
            spellcheck="false"
            aria-autocomplete="list"
            cdkFocusInitial
            class="h-full min-w-0 flex-1 border-0 bg-transparent text-sm text-text outline-none placeholder:text-text-muted focus-visible:outline-none"
            [attr.maxlength]="maxLength"
            [placeholder]="text.placeholder"
            [value]="query()"
            [attr.aria-expanded]="items().length > 0"
            [attr.aria-controls]="items().length > 0 ? 'palette-listbox' : null"
            [attr.aria-activedescendant]="activeItem() ? optionId(activeItem()!) : null"
            (input)="onInput(input.value)"
            (keydown)="onInputKeydown($event)"
            data-testid="palette-input"
          />
        </div>

        <p class="sr-only" role="status" aria-live="polite">{{ status() }}</p>

        @if (items().length > 0) {
          <div
            id="palette-listbox"
            role="listbox"
            class="mt-3 max-h-[min(60vh,420px)] overflow-y-auto"
            [attr.aria-label]="text.results"
          >
            @for (group of groups(); track group.section) {
              <div
                role="group"
                class="mb-2"
                [attr.aria-labelledby]="'palette-group-' + group.section"
                [attr.data-section]="group.section"
              >
                <div
                  role="presentation"
                  [id]="'palette-group-' + group.section"
                  class="px-3 pt-2 pb-1 text-xs font-bold tracking-[0.6px] text-text-muted uppercase"
                >
                  {{ group.label }}
                </div>
                @for (item of group.items; track item.key) {
                  <div
                    role="option"
                    [id]="optionId(item)"
                    [attr.aria-selected]="item.key === activeItem()?.key"
                    class="flex cursor-pointer flex-col gap-0.5 rounded-chip px-3 py-2 text-sm text-text"
                    [class.bg-primary-tint]="item.key === activeItem()?.key"
                    (mousemove)="activate(item)"
                    (mousedown)="$event.preventDefault(); choose(item)"
                    [attr.data-key]="item.key"
                  >
                    <span class="font-medium">{{ item.label }}</span>
                    @if (item.detail) {
                      <span class="text-xs text-text-muted">{{ item.detail }}</span>
                    }
                  </div>
                }
              </div>
            }
          </div>
        }

        <div class="mt-3 flex flex-col items-start gap-2 text-sm text-text-muted">
          @if (showSkeleton()) {
            <div
              class="flex w-full flex-col gap-2"
              aria-hidden="true"
              data-testid="palette-loading"
            >
              <span class="h-4 w-2/3 animate-pulse rounded-chip bg-surface-muted"></span>
              <span class="h-4 w-1/2 animate-pulse rounded-chip bg-surface-muted"></span>
            </div>
          } @else if (dataState() === 'error') {
            <p class="m-0" data-testid="palette-error">{{ text.failed }}</p>
            <button type="button" [class]="secondaryButton" (click)="retry()">
              {{ text.retry }}
            </button>
          } @else if (noResult()) {
            <p class="m-0 wrap-anywhere" data-testid="palette-empty">
              {{ text.noResult(query().trim()) }}
            </p>
            <button type="button" [class]="linkClass" (click)="clear()">{{ text.clear }}</button>
          } @else if (showMinLength()) {
            <p class="m-0">{{ text.minLength }}</p>
          }
        </div>
      </div>
    </mc-modal-dialog>
  `,
})
export class CommandPalette {
  private readonly api = inject(Api);
  private readonly auth = inject(AuthService);
  private readonly inactivity = inject(InactivityService);
  private readonly palette = inject(CommandPaletteService);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);

  private readonly input = viewChild<ElementRef<HTMLInputElement>>('input');

  protected readonly text = fr.palette;
  protected readonly maxLength = SEARCH_MAX_LENGTH;
  protected readonly linkClass = LINK_CLASS;
  protected readonly secondaryButton = SECONDARY_BUTTON_CLASS;

  protected readonly query = signal('');
  private readonly dataResults = signal<readonly PaletteItem[]>([]);
  protected readonly dataState = signal<DataState>('idle');
  private readonly slow = signal(false);
  private readonly activeKey = signal<string | null>(null);

  /** Only a signed-in user with no pending password change and no session dialog. */
  private readonly allowed = computed(() => {
    const user = this.auth.user();
    return (
      this.auth.status() === 'authenticated' &&
      user !== null &&
      !user.must_change_password &&
      !this.inactivity.warningVisible()
    );
  });
  protected readonly isOpen = computed(() => this.palette.isOpen() && this.allowed());

  private readonly roles = computed(() => this.auth.user()?.roles);
  private readonly searchesData = computed(() => canSearchData(this.roles()));
  private readonly trimmed = computed(() => this.query().trim());

  protected readonly items = computed<readonly PaletteItem[]>(() => [
    ...screenItems(this.roles(), this.trimmed()),
    ...this.dataResults(),
  ]);
  protected readonly groups = computed(() => groupItems(this.items()));
  protected readonly activeItem = computed<PaletteItem | null>(() => {
    const items = this.items();
    return items.find((item) => item.key === this.activeKey()) ?? items[0] ?? null;
  });

  protected readonly showSkeleton = computed(() => this.dataState() === 'loading' && this.slow());
  protected readonly showMinLength = computed(
    () =>
      this.searchesData() && this.trimmed().length > 0 && this.trimmed().length < SEARCH_MIN_LENGTH,
  );
  protected readonly noResult = computed(
    () =>
      this.trimmed().length > 0 &&
      this.items().length === 0 &&
      (this.dataState() === 'done' ||
        !this.searchesData() ||
        this.trimmed().length < SEARCH_MIN_LENGTH),
  );
  protected readonly status = computed(() => {
    if (this.dataState() === 'loading') return this.text.loading;
    if (this.dataState() === 'error') return this.text.failed;
    return this.trimmed() ? this.text.count(this.items().length) : '';
  });

  private debounce: ReturnType<typeof setTimeout> | null = null;
  private slowTimer: ReturnType<typeof setTimeout> | null = null;
  /** Answers of an older query are dropped. */
  private sequence = 0;

  constructor() {
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationStart),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.close());
    effect(() => {
      if (!this.allowed()) untracked(() => this.close());
    });
    // The field gets the focus as soon as the palette is drawn (the dialog's trap would
    // otherwise pick the first tabbable element only once it is laid out).
    const injector = inject(Injector);
    effect(() => {
      if (this.isOpen()) {
        afterNextRender(() => this.input()?.nativeElement.focus(), { injector });
      }
    });
    inject(DestroyRef).onDestroy(() => this.cancelTimers());
  }

  protected onDocumentKeydown(event: KeyboardEvent): void {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k' || event.altKey) {
      return;
    }
    if (!this.allowed()) return;
    event.preventDefault();
    if (this.isOpen()) {
      this.input()?.nativeElement.select();
      return;
    }
    this.palette.open();
  }

  protected onInput(value: string): void {
    this.query.set(value);
    this.activeKey.set(null);
    this.scheduleSearch();
  }

  protected onInputKeydown(event: KeyboardEvent): void {
    const items = this.items();
    if (items.length === 0) return;
    const index = Math.max(
      0,
      items.findIndex((item) => item.key === this.activeItem()?.key),
    );
    let next: number | null = null;
    switch (event.key) {
      case 'ArrowDown':
        next = (index + 1) % items.length;
        break;
      case 'ArrowUp':
        next = (index - 1 + items.length) % items.length;
        break;
      case 'Home':
        if (event.ctrlKey) next = 0;
        break;
      case 'End':
        if (event.ctrlKey) next = items.length - 1;
        break;
      case 'Enter': {
        const item = this.activeItem();
        if (item) {
          event.preventDefault();
          this.choose(item);
        }
        return;
      }
    }
    if (next !== null) {
      event.preventDefault();
      this.activate(items[next]);
    }
  }

  protected activate(item: PaletteItem): void {
    if (this.activeKey() === item.key) return;
    this.activeKey.set(item.key);
    this.document.getElementById(this.optionId(item))?.scrollIntoView?.({ block: 'nearest' });
  }

  protected choose(item: PaletteItem): void {
    this.close();
    void this.router.navigate([item.path], { queryParams: item.queryParams });
  }

  protected optionId(item: PaletteItem): string {
    return `palette-option-${item.key}`;
  }

  protected retry(): void {
    void this.search(this.trimmed());
  }

  protected clear(): void {
    this.onInput('');
    this.input()?.nativeElement.focus();
  }

  /** Escape: close; the dialog's focus trap gives the focus back to where it was. */
  protected dismiss(): void {
    this.close();
  }

  private close(): void {
    this.palette.close();
    this.cancelTimers();
    this.sequence += 1;
    this.query.set('');
    this.dataResults.set([]);
    this.dataState.set('idle');
    this.activeKey.set(null);
  }

  private scheduleSearch(): void {
    if (this.debounce !== null) clearTimeout(this.debounce);
    this.debounce = null;
    const query = this.trimmed();
    if (!this.searchesData() || query.length < SEARCH_MIN_LENGTH) {
      this.sequence += 1;
      this.cancelSlowTimer();
      this.dataResults.set([]);
      this.dataState.set('idle');
      return;
    }
    this.debounce = setTimeout(() => {
      this.debounce = null;
      void this.search(query);
    }, SEARCH_DEBOUNCE_MS);
  }

  private async search(query: string): Promise<void> {
    const sequence = ++this.sequence;
    this.dataState.set('loading');
    this.slow.set(false);
    this.cancelSlowTimer();
    this.slowTimer = setTimeout(() => this.slow.set(true), SKELETON_DELAY_MS);
    try {
      const results = await this.api.invoke(searchList, { q: query }, silentErrors());
      if (sequence !== this.sequence) return;
      this.dataResults.set(dataItems(results));
      this.dataState.set('done');
    } catch {
      if (sequence !== this.sequence) return;
      this.dataResults.set([]);
      this.dataState.set('error');
    } finally {
      if (sequence === this.sequence) this.cancelSlowTimer();
    }
  }

  private cancelSlowTimer(): void {
    if (this.slowTimer !== null) clearTimeout(this.slowTimer);
    this.slowTimer = null;
    this.slow.set(false);
  }

  private cancelTimers(): void {
    if (this.debounce !== null) clearTimeout(this.debounce);
    this.debounce = null;
    this.cancelSlowTimer();
  }
}
