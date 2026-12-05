import { CdkConnectedOverlay, CdkOverlayOrigin, ConnectedPosition } from '@angular/cdk/overlay';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormControl,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  LucideCalendarDays,
  LucideChartColumn,
  LucideChevronLeft,
  LucideChevronRight,
  LucideFunnel,
  LucideLayoutGrid,
  LucideLayers,
  LucideList,
  LucidePlus,
  LucideSearch,
  LucideStar,
  LucideTrash2,
  LucideX,
} from '@lucide/angular';

import { AuthService } from '../../core/auth/auth.service';
import { NotificationService } from '../../core/notifications/notification.service';
import { DisplayPreferencesService } from '../../core/preferences/display-preferences.service';
import { fr } from '../../i18n/fr';
import {
  DANGER_BUTTON_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from '../buttons/button-classes';
import { ModalDialog } from '../dialog/modal-dialog';
import { FormField, INPUT_CLASS, controlError, describedBy } from '../forms/form-field';
import {
  ControlPanelConfig,
  ControlPanelState,
  FAVORITE_NAME_MAX_LENGTH,
  Favorite,
  FilterOption,
  GroupByOption,
  SEARCH_TERM_MAX_LENGTH,
  ViewMode,
  cleanTerms,
  parseControlPanelState,
  parseFavorites,
  toQueryParams,
  withExclusiveFilters,
} from './control-panel.state';

export interface Crumb {
  readonly label: string;
  /** Absent on the last crumb (the current page). */
  readonly link?: string;
}

type Facet =
  | { readonly kind: 'search'; readonly key: string; readonly label: string }
  | {
      readonly kind: 'filter';
      readonly key: string;
      readonly label: string;
      readonly group: string;
    }
  | { readonly kind: 'groupBy'; readonly key: string; readonly label: string };

const NUMBER = new Intl.NumberFormat('fr-FR');
const PANEL_POSITIONS: ConnectedPosition[] = [
  { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 8 },
  { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 8 },
  { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -8 },
];
const PANEL_ITEM_CLASS =
  'flex w-full items-center gap-2 rounded-chip px-2 py-1.5 text-left text-text hover:bg-bg';
const ICON_BUTTON_CLASS =
  'inline-flex size-8 items-center justify-center rounded-chip text-text-muted ' +
  'hover:bg-bg hover:text-text disabled:cursor-not-allowed disabled:opacity-40';

let nextId = 0;

/**
 * Control panel of a list screen (cahier §9.3): breadcrumb, "Nouveau" button, facet search
 * (typed text, Filtres / Regrouper par / Favoris), view switcher and pager. Its whole state
 * lives in the URL query string, so a reload or a shared link restores it; the screen
 * reads it from `stateChange` (or `parseControlPanelState`) to fetch its data.
 */
@Component({
  selector: 'mc-control-panel',
  imports: [
    CdkConnectedOverlay,
    CdkOverlayOrigin,
    FormField,
    LucideCalendarDays,
    LucideChartColumn,
    LucideChevronLeft,
    LucideChevronRight,
    LucideFunnel,
    LucideLayoutGrid,
    LucideLayers,
    LucideList,
    LucidePlus,
    LucideSearch,
    LucideStar,
    LucideTrash2,
    LucideX,
    ModalDialog,
    ReactiveFormsModule,
    RouterLink,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <section [attr.aria-label]="text.panel" class="flex flex-col gap-3 px-5 pt-5 pb-3.5">
      <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
        <nav [attr.aria-label]="text.breadcrumb" class="min-w-0">
          <ol class="flex flex-wrap items-center gap-2">
            @for (crumb of breadcrumb(); track $index; let last = $last) {
              <li class="flex min-w-0 items-center gap-2">
                @if (last) {
                  <h1
                    aria-current="page"
                    class="font-display text-24 font-extrabold tracking-[-0.4px] wrap-anywhere"
                  >
                    {{ crumb.label }}
                  </h1>
                } @else {
                  @if (crumb.link) {
                    <a
                      [routerLink]="crumb.link"
                      class="font-display text-18 font-semibold text-text-muted hover:text-primary"
                      >{{ crumb.label }}</a
                    >
                  } @else {
                    <span class="font-display text-18 font-semibold text-text-muted">{{
                      crumb.label
                    }}</span>
                  }
                  <svg
                    lucideChevronRight
                    [size]="16"
                    class="text-text-muted"
                    aria-hidden="true"
                  ></svg>
                }
              </li>
            }
          </ol>
        </nav>
        @if (subtitle()) {
          <span class="text-13 text-text-muted" data-testid="subtitle">{{ subtitle() }}</span>
        }
        @if (newLabel(); as label) {
          @if (newLink(); as link) {
            <a [routerLink]="link" [class]="primaryClass + ' ms-auto'" data-testid="new">
              <svg lucidePlus [size]="14" [strokeWidth]="2.5" aria-hidden="true"></svg>{{ label }}
            </a>
          } @else {
            <button
              type="button"
              [class]="primaryClass + ' ms-auto'"
              data-testid="new"
              (click)="create.emit()"
            >
              <svg lucidePlus [size]="14" [strokeWidth]="2.5" aria-hidden="true"></svg>{{ label }}
            </button>
          }
        }
      </div>

      <div class="flex flex-wrap items-center gap-3">
        <div
          class="flex min-h-[42px] max-w-[680px] flex-[1_1_420px] items-center gap-2 rounded-[12px] border border-border bg-surface py-1 pr-2 pl-3 focus-within:border-primary"
        >
          <svg lucideSearch [size]="16" class="shrink-0 text-text-muted" aria-hidden="true"></svg>
          <div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            @for (facet of facets(); track facet.key) {
              <span
                data-testid="facet"
                class="inline-flex items-center gap-1.5 rounded-chip py-1 pr-1.5 pl-2.5 text-13"
                [class]="
                  facet.kind === 'groupBy'
                    ? 'bg-info-tint text-info'
                    : facet.kind === 'search'
                      ? 'bg-bg text-text'
                      : 'bg-primary-tint text-primary'
                "
              >
                {{ facet.label }}
                <button
                  type="button"
                  class="inline-flex size-5 items-center justify-center rounded-full hover:bg-surface"
                  [attr.aria-label]="removeLabel(facet)"
                  (click)="removeFacet(facet)"
                >
                  <svg lucideX [size]="14" aria-hidden="true"></svg>
                </button>
              </span>
            }
            <label [for]="inputId" class="sr-only">{{ searchLabel() }}</label>
            <input
              #searchInput
              [id]="inputId"
              type="text"
              autocomplete="off"
              data-testid="search-input"
              [maxLength]="termMaxLength"
              [placeholder]="searchPlaceholder()"
              [value]="draft()"
              [attr.aria-describedby]="hintId"
              (input)="draft.set(searchInput.value)"
              (keydown)="onSearchKeydown($event)"
              class="h-8 min-w-[120px] flex-1 border-0 bg-transparent text-sm text-text outline-none placeholder:text-text-muted"
            />
            <span [id]="hintId" class="sr-only">{{ text.searchHint }}</span>
          </div>
          @if (hasOptions()) {
            <button
              #toggle
              type="button"
              cdkOverlayOrigin
              #origin="cdkOverlayOrigin"
              data-testid="options-toggle"
              aria-haspopup="dialog"
              [attr.aria-expanded]="panelOpen()"
              [attr.aria-controls]="panelOpen() ? panelId : null"
              (click)="togglePanel()"
              class="inline-flex shrink-0 items-center gap-1.5 rounded-chip bg-bg px-2.5 py-1.5 text-13 text-text hover:bg-surface-muted"
            >
              <svg lucideFunnel [size]="14" aria-hidden="true"></svg>{{ text.options }}
            </button>
            <ng-template
              cdkConnectedOverlay
              [cdkConnectedOverlayOrigin]="origin"
              [cdkConnectedOverlayOpen]="panelOpen()"
              [cdkConnectedOverlayPositions]="positions"
              (overlayOutsideClick)="onOutsideClick($event)"
              (overlayKeydown)="onPanelKeydown($event)"
              (detach)="panelOpen.set(false)"
            >
              <div
                #panel
                [id]="panelId"
                role="dialog"
                [attr.aria-label]="text.options"
                data-testid="options-panel"
                class="flex max-h-[70vh] max-w-[min(92vw,720px)] flex-wrap gap-6 overflow-y-auto rounded-card border border-border bg-surface p-4 text-sm text-text shadow-overlay"
              >
                @if (filters().length > 0) {
                  <fieldset class="min-w-44 flex-1">
                    <legend class="mb-2 flex items-center gap-2 font-semibold">
                      <svg lucideFunnel [size]="14" class="text-primary" aria-hidden="true"></svg>
                      {{ text.filters }}
                    </legend>
                    @for (group of filterGroups(); track group.label; let first = $first) {
                      @if (!first) {
                        <hr class="my-2 border-border" />
                      }
                      @for (option of group.options; track option.id) {
                        <label [class]="itemClass">
                          <input
                            type="checkbox"
                            class="size-4 accent-primary"
                            [attr.data-filter]="option.id"
                            [checked]="state().filters.includes(option.id)"
                            (change)="toggleFilter(option.id)"
                          />
                          {{ option.label }}
                        </label>
                      }
                    }
                  </fieldset>
                }
                @if (groupBys().length > 0) {
                  <fieldset class="min-w-44 flex-1">
                    <legend class="mb-2 flex items-center gap-2 font-semibold">
                      <svg lucideLayers [size]="14" class="text-info" aria-hidden="true"></svg>
                      {{ text.groupBy }}
                    </legend>
                    @for (option of groupBys(); track option.id) {
                      <label [class]="itemClass">
                        <input
                          type="checkbox"
                          class="size-4 accent-primary"
                          [attr.data-groupby]="option.id"
                          [checked]="state().groupBy.includes(option.id)"
                          (change)="toggleGroupBy(option.id)"
                        />
                        {{ option.label }}
                      </label>
                    }
                  </fieldset>
                }
                @if (favoritesKey()) {
                  <fieldset class="min-w-44 flex-1" data-testid="favorites">
                    <legend class="mb-2 flex items-center gap-2 font-semibold">
                      <svg lucideStar [size]="14" class="text-warning" aria-hidden="true"></svg>
                      {{ text.favorites }}
                    </legend>
                    @if (favoritesScope()) {
                      <ul>
                        @for (favorite of favorites(); track favorite.name) {
                          <li class="flex items-center gap-1">
                            <button
                              type="button"
                              [class]="itemClass"
                              data-testid="apply-favorite"
                              [attr.aria-label]="text.applyFavorite(favorite.name)"
                              (click)="applyFavorite(favorite)"
                            >
                              {{ favorite.name }}
                            </button>
                            <button
                              type="button"
                              [class]="iconButtonClass"
                              data-testid="delete-favorite"
                              [attr.aria-label]="text.deleteFavorite(favorite.name)"
                              (click)="askDelete(favorite)"
                            >
                              <svg lucideTrash2 [size]="14" aria-hidden="true"></svg>
                            </button>
                          </li>
                        } @empty {
                          <li class="px-2 py-1.5 text-13 text-text-muted">
                            {{ text.noFavorites }}
                          </li>
                        }
                      </ul>
                      <hr class="my-2 border-border" />
                      <button
                        type="button"
                        [class]="itemClass + ' font-medium text-primary'"
                        data-testid="save-favorite"
                        (click)="openSave()"
                      >
                        {{ text.saveFavorite }}
                      </button>
                    } @else {
                      <p
                        class="px-2 py-1.5 text-13 text-text-muted"
                        data-testid="favorites-signed-out"
                      >
                        {{ text.favoritesSignedOut }}
                      </p>
                    }
                  </fieldset>
                }
              </div>
            </ng-template>
          }
        </div>

        <div class="ms-auto flex items-center gap-3 text-13 text-text-muted">
          @if (range(); as label) {
            <nav [attr.aria-label]="text.pager" class="flex items-center gap-1">
              <span data-testid="pager-range" aria-live="polite" class="me-1 tabular-nums">{{
                label
              }}</span>
              <button
                type="button"
                [class]="iconButtonClass"
                data-testid="previous-page"
                [attr.aria-label]="text.previousPage"
                [disabled]="currentPage() <= 1"
                (click)="goToPage(currentPage() - 1)"
              >
                <svg lucideChevronLeft [size]="16" aria-hidden="true"></svg>
              </button>
              <button
                type="button"
                [class]="iconButtonClass"
                data-testid="next-page"
                [attr.aria-label]="text.nextPage"
                [disabled]="currentPage() >= lastPage()"
                (click)="goToPage(currentPage() + 1)"
              >
                <svg lucideChevronRight [size]="16" aria-hidden="true"></svg>
              </button>
            </nav>
          }
          @if (views().length > 1) {
            <div
              role="group"
              [attr.aria-label]="text.views"
              class="flex rounded-control border border-border bg-surface p-[3px]"
            >
              @for (view of views(); track view) {
                <button
                  type="button"
                  [attr.data-view]="view"
                  [attr.aria-label]="text.view[view]"
                  [attr.aria-pressed]="state().view === view"
                  (click)="setView(view)"
                  class="inline-flex h-[30px] w-[34px] items-center justify-center rounded-[7px]"
                  [class]="
                    state().view === view
                      ? 'bg-primary text-on-primary'
                      : 'bg-transparent text-text hover:bg-bg'
                  "
                >
                  @switch (view) {
                    @case ('list') {
                      <svg lucideList [size]="15" aria-hidden="true"></svg>
                    }
                    @case ('kanban') {
                      <svg lucideLayoutGrid [size]="15" aria-hidden="true"></svg>
                    }
                    @case ('calendar') {
                      <svg lucideCalendarDays [size]="15" aria-hidden="true"></svg>
                    }
                    @case ('graph') {
                      <svg lucideChartColumn [size]="15" aria-hidden="true"></svg>
                    }
                  }
                </button>
              }
            </div>
          }
        </div>
      </div>
    </section>

    <mc-modal-dialog
      [open]="saveOpen()"
      [heading]="text.saveHeading"
      [dismissible]="true"
      (dismissed)="closeSave()"
    >
      <p body>{{ text.saveBody }}</p>
      <form class="grid gap-4" novalidate (submit)="saveFavorite($event)">
        <mc-form-field [fieldId]="nameId" [label]="text.favoriteName" [error]="nameError()">
          <input
            #nameInput
            [id]="nameId"
            type="text"
            data-testid="favorite-name"
            [formControl]="favoriteName"
            [class]="inputClass"
            [attr.aria-invalid]="nameError() ? true : null"
            [attr.aria-describedby]="describedBy(nameId, false, nameError())"
            (blur)="favoriteName.markAsTouched()"
          />
        </mc-form-field>
        <div class="flex flex-wrap justify-end gap-2">
          <button type="button" [class]="secondaryClass" (click)="closeSave()">
            {{ text.cancel }}
          </button>
          <button type="submit" [class]="primaryClass" data-testid="confirm-save">
            {{ text.confirmSave }}
          </button>
        </div>
      </form>
    </mc-modal-dialog>

    <mc-modal-dialog
      [open]="pendingDelete() !== null"
      [heading]="text.deleteHeading"
      dialogRole="alertdialog"
      [dismissible]="true"
      (dismissed)="closeDelete()"
    >
      <p body data-testid="delete-body">{{ text.deleteBody(pendingDelete()?.name ?? '') }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button type="button" [class]="secondaryClass" cdkFocusInitial (click)="closeDelete()">
          {{ text.cancel }}
        </button>
        <button
          type="button"
          [class]="dangerClass"
          data-testid="confirm-delete"
          (click)="deleteFavorite()"
        >
          {{ text.confirmDelete }}
        </button>
      </div>
    </mc-modal-dialog>
  `,
})
export class ControlPanel {
  readonly breadcrumb = input.required<readonly Crumb[]>();
  readonly subtitle = input<string | null>(null);
  /** `null` hides the button (e.g. role without the create right). */
  readonly newLabel = input<string | null>(null);
  /** Router link of "Nouveau"; without it the button emits `create`. */
  readonly newLink = input<string | null>(null);
  readonly searchLabel = input.required<string>();
  readonly searchPlaceholder = input('');
  readonly filters = input<readonly FilterOption[]>([]);
  readonly groupBys = input<readonly GroupByOption[]>([]);
  readonly views = input<readonly ViewMode[]>(['list']);
  /** Number of records matching the current search; `null` while unknown (pager hidden). */
  readonly total = input<number | null>(null);
  readonly pageSize = input(25);
  /** Screen key of the favorites (per user); `null` = no favorites on this screen. */
  readonly favoritesKey = input<string | null>(null);
  /** One search term at most: Enter replaces the current term (single-value API). */
  readonly singleSearch = input(false);

  readonly create = output();
  readonly stateChange = output<ControlPanelState>();

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);
  private readonly preferences = inject(DisplayPreferencesService);
  private readonly notifications = inject(NotificationService);
  private readonly user = inject(AuthService).user;

  private readonly toggleButton = viewChild<ElementRef<HTMLButtonElement>>('toggle');
  private readonly panelElement = viewChild<ElementRef<HTMLElement>>('panel');
  private readonly searchInput = viewChild.required<ElementRef<HTMLInputElement>>('searchInput');
  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');

  protected readonly text = fr.controlPanel;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly itemClass = PANEL_ITEM_CLASS;
  protected readonly iconButtonClass = ICON_BUTTON_CLASS;
  protected readonly positions = PANEL_POSITIONS;
  protected readonly termMaxLength = SEARCH_TERM_MAX_LENGTH;
  protected readonly describedBy = describedBy;

  private readonly id = nextId++;
  protected readonly inputId = `mc-cp-${this.id}-search`;
  protected readonly hintId = `mc-cp-${this.id}-hint`;
  protected readonly panelId = `mc-cp-${this.id}-panel`;
  protected readonly nameId = `mc-cp-${this.id}-favorite-name`;

  protected readonly draft = signal('');
  protected readonly panelOpen = signal(false);
  protected readonly saveOpen = signal(false);
  protected readonly pendingDelete = signal<Favorite | null>(null);
  private readonly favoritesVersion = signal(0);

  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  private readonly config = computed<ControlPanelConfig>(() => ({
    filters: this.filters(),
    groupBys: this.groupBys(),
    views: this.views(),
    singleSearch: this.singleSearch(),
  }));

  /** Current state, always read from the URL. */
  readonly state = computed(() => parseControlPanelState(this.params(), this.config()));

  protected readonly hasOptions = computed(
    () => this.filters().length > 0 || this.groupBys().length > 0 || !!this.favoritesKey(),
  );

  protected readonly filterGroups = computed(() => {
    const groups = new Map<string, FilterOption[]>();
    for (const option of this.filters()) {
      groups.set(option.group, [...(groups.get(option.group) ?? []), option]);
    }
    return [...groups].map(([label, options]) => ({ label, options }));
  });

  /** Facets in display order: search, one per filter group, group-by. */
  protected readonly facets = computed<Facet[]>(() => {
    const state = this.state();
    const facets: Facet[] = [];
    if (state.search.length > 0) {
      facets.push({
        kind: 'search',
        key: 'search',
        label: `${this.text.searchFacet} : ${state.search.join(this.text.or)}`,
      });
    }
    for (const group of this.filterGroups()) {
      const active = group.options.filter((option) => state.filters.includes(option.id));
      if (active.length > 0) {
        facets.push({
          kind: 'filter',
          key: `filter:${group.label}`,
          group: group.label,
          label: `${group.label} : ${active.map((option) => option.label).join(this.text.or)}`,
        });
      }
    }
    if (state.groupBy.length > 0) {
      const labels = state.groupBy.map(
        (id) => this.groupBys().find((option) => option.id === id)?.label ?? id,
      );
      facets.push({ kind: 'groupBy', key: 'groupBy', label: this.text.groupFacet(labels) });
    }
    return facets;
  });

  protected readonly lastPage = computed(() => {
    const total = this.total();
    return total === null ? Infinity : Math.max(1, Math.ceil(total / this.pageSize()));
  });
  protected readonly currentPage = computed(() => Math.min(this.state().page, this.lastPage()));
  protected readonly range = computed(() => {
    const total = this.total();
    if (total === null || total <= 0) {
      return null;
    }
    const first = (this.currentPage() - 1) * this.pageSize() + 1;
    const last = Math.min(this.currentPage() * this.pageSize(), total);
    return this.text.range(NUMBER.format(first), NUMBER.format(last), NUMBER.format(total));
  });

  protected readonly favoritesScope = computed(() => {
    const user = this.user();
    const key = this.favoritesKey();
    return user && key ? `${user.id}.${key}` : null;
  });
  protected readonly favorites = computed(() => {
    this.favoritesVersion();
    const scope = this.favoritesScope();
    return scope ? parseFavorites(this.preferences.get('favorites', scope)) : [];
  });

  protected readonly favoriteName = new FormControl('', {
    nonNullable: true,
    validators: [
      Validators.required,
      Validators.maxLength(FAVORITE_NAME_MAX_LENGTH),
      (control: AbstractControl): ValidationErrors | null => {
        const name = String(control.value).trim().toLocaleLowerCase('fr');
        return this.favorites().some((favorite) => favorite.name.toLocaleLowerCase('fr') === name)
          ? { taken: true }
          : null;
      },
    ],
  });

  constructor() {
    effect(() => this.stateChange.emit(this.state()));
    // A page past the end (records deleted, hand-edited URL) moves to the last page; never
    // runs while the total is unknown.
    effect(() => {
      const total = this.total();
      const state = this.state();
      if (total !== null && state.page > this.lastPage()) {
        this.navigate({ ...state, page: this.lastPage() }, true);
      }
    });
  }

  protected removeLabel(facet: Facet): string {
    if (facet.kind === 'filter') return this.text.removeFacet(facet.group);
    if (facet.kind === 'groupBy') return this.text.removeGroupBy;
    return this.text.removeSearch;
  }

  protected onSearchKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      const term = this.draft().trim();
      if (term) {
        const state = this.state();
        const search = this.singleSearch() ? [term] : [...state.search, term];
        this.navigate({ ...state, search: cleanTerms(search), page: 1 });
      }
      this.draft.set('');
      this.searchInput().nativeElement.value = '';
    } else if (event.key === 'Backspace' && this.draft() === '') {
      const last = this.facets().at(-1);
      if (last) {
        event.preventDefault();
        this.removeFacet(last);
      }
    }
  }

  protected removeFacet(facet: Facet): void {
    const state = this.state();
    if (facet.kind === 'search') {
      this.navigate({ ...state, search: [], page: 1 });
    } else if (facet.kind === 'groupBy') {
      this.navigate({ ...state, groupBy: [], page: 1 });
    } else {
      const ids = new Set(
        this.filters()
          .filter((option) => option.group === facet.group)
          .map((option) => option.id),
      );
      this.navigate({ ...state, filters: state.filters.filter((id) => !ids.has(id)), page: 1 });
    }
    this.searchInput().nativeElement.focus();
  }

  protected toggleFilter(id: string): void {
    const state = this.state();
    const filters = state.filters.includes(id)
      ? state.filters.filter((other) => other !== id)
      : withExclusiveFilters([...state.filters, id], this.filters());
    this.navigate({ ...state, filters, page: 1 });
  }

  protected toggleGroupBy(id: string): void {
    const state = this.state();
    const groupBy = state.groupBy.includes(id)
      ? state.groupBy.filter((other) => other !== id)
      : [...state.groupBy, id];
    this.navigate({ ...state, groupBy, page: 1 });
  }

  protected setView(view: ViewMode): void {
    if (view !== this.state().view) {
      this.navigate({ ...this.state(), view });
    }
  }

  protected goToPage(page: number): void {
    this.navigate({ ...this.state(), page: Math.min(Math.max(1, page), this.lastPage()) });
  }

  protected togglePanel(): void {
    if (this.panelOpen()) {
      this.closePanel(false);
      return;
    }
    this.panelOpen.set(true);
    afterNextRender(
      () => this.panelElement()?.nativeElement.querySelector<HTMLElement>('input, button')?.focus(),
      { injector: this.injector },
    );
  }

  protected onOutsideClick(event: MouseEvent): void {
    // The toggle handles its own clicks (otherwise the panel would close then reopen).
    const toggle = this.toggleButton()?.nativeElement;
    if (toggle && event.target instanceof Node && toggle.contains(event.target)) {
      return;
    }
    this.closePanel(false);
  }

  protected onPanelKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closePanel(true);
    }
  }

  private closePanel(restoreFocus: boolean): void {
    this.panelOpen.set(false);
    if (restoreFocus) {
      this.toggleButton()?.nativeElement.focus();
    }
  }

  protected applyFavorite(favorite: Favorite): void {
    // Search terms are kept: they are never part of a favorite.
    this.navigate({
      ...this.state(),
      filters: favorite.filters,
      groupBy: favorite.groupBy,
      view: favorite.view,
      page: 1,
    });
    this.closePanel(true);
  }

  protected openSave(): void {
    this.closePanel(false);
    this.favoriteName.reset('');
    this.saveOpen.set(true);
  }

  protected closeSave(): void {
    this.saveOpen.set(false);
    this.toggleButton()?.nativeElement.focus();
  }

  protected nameError(): string | null {
    const errors = this.favoriteName.errors;
    if (this.favoriteName.touched && errors?.['taken']) return this.text.favoriteNameTaken;
    if (this.favoriteName.touched && errors?.['maxlength']) {
      return this.text.favoriteNameTooLong(FAVORITE_NAME_MAX_LENGTH);
    }
    return controlError(this.favoriteName);
  }

  protected saveFavorite(event: Event): void {
    event.preventDefault();
    this.favoriteName.updateValueAndValidity();
    this.favoriteName.markAsTouched();
    const scope = this.favoritesScope();
    if (this.favoriteName.invalid || !scope) {
      this.nameInput()?.nativeElement.focus();
      return;
    }
    const { filters, groupBy, view } = this.state();
    const favorite: Favorite = { name: this.favoriteName.value.trim(), filters, groupBy, view };
    this.writeFavorites(scope, [...this.favorites(), favorite]);
    this.notifications.success(this.text.favoriteSaved(favorite.name));
    this.closeSave();
  }

  protected askDelete(favorite: Favorite): void {
    this.closePanel(false);
    this.pendingDelete.set(favorite);
  }

  protected closeDelete(): void {
    this.pendingDelete.set(null);
    this.toggleButton()?.nativeElement.focus();
  }

  protected deleteFavorite(): void {
    const favorite = this.pendingDelete();
    const scope = this.favoritesScope();
    if (favorite && scope) {
      this.writeFavorites(
        scope,
        this.favorites().filter((other) => other.name !== favorite.name),
      );
      this.notifications.success(this.text.favoriteDeleted(favorite.name));
    }
    this.closeDelete();
  }

  private writeFavorites(scope: string, favorites: readonly Favorite[]): void {
    this.preferences.set('favorites', JSON.stringify(favorites), scope);
    this.favoritesVersion.update((version) => version + 1);
  }

  private navigate(state: ControlPanelState, replaceUrl = false): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: toQueryParams(state, this.config()),
      queryParamsHandling: 'merge',
      replaceUrl,
    });
  }
}
