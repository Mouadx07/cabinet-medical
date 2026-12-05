import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, UrlTree } from '@angular/router';
import {
  LucideArrowDown,
  LucideArrowUp,
  LucideChevronDown,
  LucideChevronRight,
  LucideChevronsUpDown,
  LucideInbox,
  LucidePlus,
  LucideRotateCw,
  LucideTriangleAlert,
} from '@lucide/angular';

import { fr } from '../../i18n/fr';
import {
  DANGER_BUTTON_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from '../buttons/button-classes';
import { QUERY_KEYS } from '../control-panel/control-panel.state';
import { formatMoney, formatNumber } from '../format/format';
import { StatusBadge } from '../status-badge/status-badge';
import { SKELETON_DELAY_MS } from '../states/loading';
import {
  ListColumn,
  ListGroup,
  SORT_QUERY_KEY,
  SortState,
  StatusOption,
  cellValue,
  formatValue,
  groupTotals,
  initials,
  isNumericColumn,
  nextSort,
  parseSort,
  toSortParam,
} from './list-view.model';

/** An action on the selected records. A destructive one is confirmed by the screen. */
export interface BulkAction {
  readonly id: string;
  readonly label: string;
  readonly danger?: boolean;
}

export interface BulkActionEvent<T> {
  readonly action: string;
  readonly ids: readonly string[];
  readonly rows: readonly T[];
}

/** A button at the end of each row; `ariaLabel` names the record (« Aperçu de « Bilan » »). */
export interface RowAction<T> {
  readonly id: string;
  readonly label: string;
  readonly ariaLabel: (row: T) => string;
}

export interface RowActionEvent<T> {
  readonly action: string;
  readonly row: T;
}

type DisplayItem<T> =
  | {
      readonly kind: 'group';
      readonly key: string;
      readonly label: string;
      readonly count: string;
      readonly expanded: boolean;
      readonly totals: Readonly<Record<string, string>>;
    }
  | { readonly kind: 'row'; readonly id: string; readonly row: T };

const SKELETON_ROWS = [0, 1, 2, 3, 4];
const STATE_ICON_CLASS =
  'mx-auto mb-3 flex size-12 items-center justify-center rounded-card bg-primary-tint text-primary';

/**
 * List view of the kit (cahier §9.3, EF-15): config-driven columns formatted by type, sort
 * by column (kept in the URL as `order`), multi-select with bulk actions, collapsible
 * groups with per-group sums, row click → form, and the §9.4 states (skeleton after
 * 300 ms, error with « Réessayer », empty state with its action). Pagination is server
 * side and driven by the control panel's pager (25 per page, D-05): the screen fetches
 * with `listQueryParams` and passes one page of rows (or groups).
 */
@Component({
  selector: 'mc-list-view',
  imports: [
    LucideArrowDown,
    LucideArrowUp,
    LucideChevronDown,
    LucideChevronRight,
    LucideChevronsUpDown,
    LucideInbox,
    LucidePlus,
    LucideRotateCw,
    LucideTriangleAlert,
    NgTemplateOutlet,
    RouterLink,
    StatusBadge,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @if (selectable() && selectedCount() > 0) {
      <div
        role="region"
        [attr.aria-label]="text.selection"
        data-testid="bulk-bar"
        class="mb-3 flex flex-wrap items-center gap-2 rounded-card border border-border bg-primary-tint px-3 py-2"
      >
        <span class="me-2 text-13 font-semibold text-text" aria-live="polite">{{
          text.selected(selectedCount())
        }}</span>
        @for (action of bulkActions(); track action.id) {
          <button
            type="button"
            data-testid="bulk-action"
            [class]="(action.danger ? dangerClass : secondaryClass) + ' h-8 px-3'"
            (click)="runBulkAction(action)"
          >
            {{ action.label }}
          </button>
        }
        <button
          type="button"
          data-testid="clear-selection"
          class="ms-auto rounded-chip px-2 py-1 text-13 font-medium text-primary hover:bg-surface"
          (click)="clearSelection()"
        >
          {{ text.clearSelection }}
        </button>
      </div>
    }

    <!-- A named, focusable region: a wide table scrolls with the keyboard too (WCAG 2.1.1). -->
    <div
      class="overflow-x-auto rounded-panel border border-border bg-surface"
      role="region"
      tabindex="0"
      data-testid="list-scroll"
      [attr.aria-label]="caption()"
      [attr.aria-busy]="loading()"
    >
      @if (error() && !loading()) {
        <div role="alert" data-testid="list-error" class="px-6 py-12 text-center">
          <div [class]="stateIconClass + ' bg-danger-tint text-danger'" aria-hidden="true">
            <svg lucideTriangleAlert [size]="22"></svg>
          </div>
          <p class="text-15 font-semibold text-text">{{ errorTitle() }}</p>
          <p class="mt-1 text-sm text-text-muted">{{ text.errorBody }}</p>
          <button
            type="button"
            data-testid="retry"
            [class]="secondaryClass + ' mt-5'"
            (click)="retry.emit()"
          >
            <svg lucideRotateCw [size]="14" aria-hidden="true"></svg>{{ text.retry }}
          </button>
        </div>
      } @else if (isEmpty()) {
        <div data-testid="list-empty" class="px-6 py-12 text-center">
          <div [class]="stateIconClass" aria-hidden="true">
            <svg lucideInbox [size]="22"></svg>
          </div>
          <p class="text-15 font-semibold text-text">{{ emptyTitle() }}</p>
          @if (emptyBody()) {
            <p class="mt-1 text-sm text-text-muted">{{ emptyBody() }}</p>
          }
          @if (emptyActionLabel(); as label) {
            @if (emptyActionLink(); as link) {
              <a [routerLink]="link" data-testid="empty-action" [class]="primaryClass + ' mt-5'">
                <svg lucidePlus [size]="14" [strokeWidth]="2.5" aria-hidden="true"></svg>{{ label }}
              </a>
            } @else {
              <button
                type="button"
                data-testid="empty-action"
                [class]="primaryClass + ' mt-5'"
                (click)="create.emit()"
              >
                <svg lucidePlus [size]="14" [strokeWidth]="2.5" aria-hidden="true"></svg>{{ label }}
              </button>
            }
          }
        </div>
      } @else {
        <table class="w-full border-collapse text-sm" data-testid="list-table">
          <caption class="sr-only">
            {{
              caption()
            }}
          </caption>
          <thead>
            <tr class="border-b border-border">
              @if (selectable()) {
                <th scope="col" class="w-9 py-2.5 ps-3.5">
                  <input
                    type="checkbox"
                    data-testid="select-all"
                    class="size-4 accent-primary"
                    [attr.aria-label]="text.selectAll"
                    [checked]="allSelected()"
                    [indeterminate]="someSelected()"
                    [disabled]="ids().length === 0 || loading()"
                    (change)="toggleAll()"
                  />
                </th>
              }
              @for (column of columns(); track column.key) {
                <th
                  scope="col"
                  [attr.aria-sort]="column.sortable ? ariaSort(column) : null"
                  [attr.data-column]="column.key"
                  class="px-3.5 py-2.5 text-12 font-semibold tracking-[0.5px] whitespace-nowrap text-text-muted uppercase"
                  [class.text-right]="numeric(column)"
                  [class.text-left]="!numeric(column)"
                >
                  @if (column.sortable) {
                    <button
                      type="button"
                      data-testid="sort"
                      class="inline-flex items-center gap-1 rounded-chip uppercase hover:text-text"
                      [class.text-text]="sort()?.field === column.key"
                      [class.flex-row-reverse]="numeric(column)"
                      (click)="sortBy(column)"
                    >
                      {{ column.label }}
                      @if (sort()?.field === column.key) {
                        @if (sort()?.direction === 'asc') {
                          <svg lucideArrowUp [size]="13" aria-hidden="true"></svg>
                        } @else {
                          <svg lucideArrowDown [size]="13" aria-hidden="true"></svg>
                        }
                      } @else {
                        <svg
                          lucideChevronsUpDown
                          [size]="13"
                          class="opacity-50"
                          aria-hidden="true"
                        ></svg>
                      }
                    </button>
                  } @else {
                    {{ column.label }}
                  }
                </th>
              }
              @if (rowActions().length > 0) {
                <th scope="col" class="px-3.5 py-2.5" data-column="actions">
                  <span class="sr-only">{{ text.actionsColumn }}</span>
                </th>
              }
            </tr>
          </thead>
          <tbody>
            @if (showSkeleton()) {
              @for (line of skeletonRows; track line) {
                <tr data-testid="skeleton-row" class="border-b border-border last:border-b-0">
                  @if (selectable()) {
                    <td class="py-3 ps-3.5"><span [class]="skeletonClass + ' size-4'"></span></td>
                  }
                  @for (column of columns(); track column.key) {
                    <td class="px-3.5 py-3">
                      <span
                        [class]="skeletonClass + ' h-4 w-24'"
                        [class.ms-auto]="numeric(column)"
                      ></span>
                    </td>
                  }
                  @if (rowActions().length > 0) {
                    <td class="px-3.5 py-3"></td>
                  }
                </tr>
              }
            } @else {
              @for (
                item of items();
                track item.kind + ':' + (item.kind === 'row' ? item.id : item.key)
              ) {
                @if (item.kind === 'group') {
                  <tr data-testid="group-row" class="border-b border-border bg-surface-muted">
                    @if (labelCells() > 0) {
                      <td [attr.colspan]="labelCells()" class="px-3.5 py-2.5">
                        <ng-container
                          [ngTemplateOutlet]="groupToggle"
                          [ngTemplateOutletContext]="{ $implicit: item }"
                        />
                      </td>
                    }
                    @for (column of trailingColumns(); track column.key; let firstTotal = $first) {
                      <td
                        class="px-3.5 py-2.5 text-13 font-semibold whitespace-nowrap tabular-nums"
                        [class.text-right]="numeric(column)"
                        [attr.data-testid]="
                          item.totals[column.key] !== undefined ? 'group-total' : null
                        "
                        [attr.data-column]="column.key"
                      >
                        @if (firstTotal && labelCells() === 0) {
                          <ng-container
                            [ngTemplateOutlet]="groupToggle"
                            [ngTemplateOutletContext]="{ $implicit: item }"
                          />
                        }
                        @if (item.totals[column.key] !== undefined) {
                          {{ formatTotal(column, item.totals[column.key]) }}
                        }
                      </td>
                    }
                    @if (rowActions().length > 0) {
                      <td></td>
                    }
                  </tr>
                } @else {
                  <tr
                    data-testid="row"
                    class="border-b border-border transition-colors duration-fast last:border-b-0 hover:bg-bg"
                    [class.cursor-pointer]="rowLink() !== null"
                    [class.bg-primary-tint]="isSelected(item.id)"
                    (click)="openRow($event, item.row)"
                  >
                    @if (selectable()) {
                      <td class="py-3 ps-3.5" data-select-cell>
                        <input
                          type="checkbox"
                          data-testid="select-row"
                          class="size-4 accent-primary"
                          [attr.aria-label]="text.selectRow(rowLabel()(item.row))"
                          [checked]="isSelected(item.id)"
                          (change)="toggleRow(item.id)"
                        />
                      </td>
                    }
                    @for (column of columns(); track column.key; let first = $first) {
                      <td
                        class="px-3.5 py-3 whitespace-nowrap"
                        [attr.data-column]="column.key"
                        [class.text-right]="numeric(column)"
                        [class.tabular-nums]="numeric(column) || column.muted"
                        [class.text-text-muted]="column.muted"
                        [class.font-semibold]="emphasized(item.row, column)"
                      >
                        @if (column.type === 'status') {
                          @if (status(item.row, column); as option) {
                            <mc-status-badge [label]="option.label" [tone]="option.tone" />
                          }
                        } @else if (first && rowLink()) {
                          <a
                            data-testid="row-link"
                            [routerLink]="linkOf(item.row)"
                            class="inline-flex items-center gap-2.5 rounded-chip font-semibold text-text hover:text-primary"
                          >
                            @if (column.avatar) {
                              <span [class]="avatarClass" aria-hidden="true">{{
                                avatar(item.row, column)
                              }}</span>
                            }
                            {{ display(item.row, column) }}
                          </a>
                        } @else {
                          <span class="inline-flex items-center gap-2.5">
                            @if (column.avatar) {
                              <span [class]="avatarClass" aria-hidden="true">{{
                                avatar(item.row, column)
                              }}</span>
                            }
                            {{ display(item.row, column) }}
                          </span>
                        }
                      </td>
                    }
                    @if (rowActions().length > 0) {
                      <td class="px-3.5 py-2 text-right whitespace-nowrap" data-select-cell>
                        <span class="inline-flex gap-1">
                          @for (action of rowActions(); track action.id) {
                            <button
                              type="button"
                              data-testid="row-action"
                              [attr.data-action]="action.id"
                              [attr.aria-label]="action.ariaLabel(item.row)"
                              class="inline-flex h-8 items-center rounded-control px-2 text-13 font-medium text-primary hover:bg-primary-tint"
                              (click)="rowAction.emit({ action: action.id, row: item.row })"
                            >
                              {{ action.label }}
                            </button>
                          }
                        </span>
                      </td>
                    }
                  </tr>
                }
              }
            }
          </tbody>
        </table>
        <ng-template #groupToggle let-item>
          <button
            type="button"
            data-testid="group-toggle"
            class="me-3 inline-flex items-center gap-1.5 rounded-chip text-13 font-semibold text-text"
            [attr.aria-expanded]="item.expanded"
            (click)="toggleGroup(item.key)"
          >
            @if (item.expanded) {
              <svg lucideChevronDown [size]="14" aria-hidden="true"></svg>
            } @else {
              <svg lucideChevronRight [size]="14" aria-hidden="true"></svg>
            }
            {{ item.label }}
            <span class="font-medium text-text-muted">{{ text.groupCount(item.count) }}</span>
          </button>
        </ng-template>
        @if (loading()) {
          <p class="sr-only" aria-live="polite" data-testid="list-loading">{{ text.loading }}</p>
        }
      }
    </div>
  `,
})
export class ListView<T> {
  /** Accessible name of the table (« Liste des patients »). */
  readonly caption = input.required<string>();
  readonly columns = input.required<readonly ListColumn<T>[]>();
  /** One page of records (flat list). Ignored when `groups` is set. */
  readonly rows = input<readonly T[]>([]);
  /** Grouped page; `null` = no group-by. */
  readonly groups = input<readonly ListGroup<T>[] | null>(null);
  readonly rowId = input.required<(row: T) => string>();
  /** Names the record in the « Sélectionner … » checkbox label. */
  readonly rowLabel = input.required<(row: T) => string>();
  /** Form of a record (row click → form); the first column becomes that link. */
  readonly rowLink = input<((row: T) => string) | null>(null);
  readonly loading = input(false);
  readonly error = input(false);
  readonly errorTitle = input<string>(fr.listView.errorTitle);
  /** « Aucun patient » (cahier §9.4). */
  readonly emptyTitle = input.required<string>();
  readonly emptyBody = input('');
  /** « Créer le premier patient »; a link when `emptyActionLink` is set, else `create`. */
  readonly emptyActionLabel = input<string | null>(null);
  readonly emptyActionLink = input<string | null>(null);
  /** Shows the selection checkboxes when not empty. */
  readonly bulkActions = input<readonly BulkAction[]>([]);
  /** Buttons at the end of each row (« Aperçu », « Télécharger »). */
  readonly rowActions = input<readonly RowAction<T>[]>([]);

  /** Current sort, on load and after each change (the screen refetches with it). */
  readonly sortChange = output<SortState | null>();
  readonly bulkAction = output<BulkActionEvent<T>>();
  readonly rowAction = output<RowActionEvent<T>>();
  readonly retry = output();
  readonly create = output();

  protected readonly text = fr.listView;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly stateIconClass = STATE_ICON_CLASS;
  protected readonly skeletonRows = SKELETON_ROWS;
  protected readonly skeletonClass = 'block animate-pulse rounded-chip bg-surface-muted';
  protected readonly avatarClass =
    'inline-flex size-[30px] shrink-0 items-center justify-center rounded-[9px] bg-primary-tint text-12 font-semibold text-primary';

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });

  readonly sort = computed(() => parseSort(this.params().get(SORT_QUERY_KEY), this.columns()), {
    equal: (a, b) => toSortParam(a) === toSortParam(b),
  });

  protected readonly selectable = computed(() => this.bulkActions().length > 0);
  private readonly collapsed = signal<ReadonlySet<string>>(new Set());

  /** Records of this page, groups flattened (a new value resets the selection). */
  private readonly allRows = computed<readonly T[]>(() => {
    const groups = this.groups();
    return groups ? groups.flatMap((group) => group.rows) : this.rows();
  });
  /**
   * Records the user can see: rows of collapsed groups are left out, so « Tout
   * sélectionner » and bulk actions never reach a hidden record.
   */
  private readonly visibleRows = computed<readonly T[]>(() => {
    const groups = this.groups();
    if (!groups) {
      return this.rows();
    }
    const collapsed = this.collapsed();
    return groups.filter((group) => !collapsed.has(group.key)).flatMap((group) => group.rows);
  });
  protected readonly ids = computed(() => this.visibleRows().map((row) => this.rowId()(row)));

  /** Cleared whenever a new page of rows arrives (sort, page, filters, refresh). */
  private readonly selected = linkedSignal<readonly T[], ReadonlySet<string>>({
    source: this.allRows,
    computation: () => new Set<string>(),
  });
  protected readonly selectedCount = computed(() => this.selected().size);
  protected readonly allSelected = computed(
    () => this.ids().length > 0 && this.ids().every((id) => this.selected().has(id)),
  );
  protected readonly someSelected = computed(() => this.selectedCount() > 0 && !this.allSelected());

  /** Data columns covered by the group label: everything before the first summed column. */
  private readonly labelSpan = computed(() => {
    const index = this.columns().findIndex((column) => column.sum && isNumericColumn(column));
    return index < 0 ? this.columns().length : index;
  });
  /** Cells of the label, checkbox column included; 0 = label shown in the first total cell. */
  protected readonly labelCells = computed(() => this.labelSpan() + (this.selectable() ? 1 : 0));
  protected readonly trailingColumns = computed(() => this.columns().slice(this.labelSpan()));

  protected readonly items = computed<DisplayItem<T>[]>(() => {
    const rowId = this.rowId();
    const toRow = (row: T): DisplayItem<T> => ({ kind: 'row', id: rowId(row), row });
    const groups = this.groups();
    if (!groups) {
      return this.rows().map(toRow);
    }
    const collapsed = this.collapsed();
    return groups.flatMap((group: ListGroup<T>) => {
      const expanded = !collapsed.has(group.key);
      const header: DisplayItem<T> = {
        kind: 'group',
        key: group.key,
        label: group.label,
        count: formatNumber(group.count),
        expanded,
        totals: groupTotals(group, this.columns()),
      };
      return expanded ? [header, ...group.rows.map(toRow)] : [header];
    });
  });

  protected readonly isEmpty = computed(
    () => !this.loading() && (this.groups() ?? this.rows()).length === 0,
  );

  protected readonly showSkeleton = signal(false);

  constructor() {
    effect(() => this.sortChange.emit(this.sort()));
    // Skeletons only when a load lasts > 300 ms (cahier §9.4); the previous rows stay
    // visible until then, so a fast page change does not flash.
    effect((onCleanup) => {
      if (!this.loading()) {
        this.showSkeleton.set(false);
        return;
      }
      const timer = setTimeout(() => this.showSkeleton.set(true), SKELETON_DELAY_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  protected numeric(column: ListColumn<T>): boolean {
    return isNumericColumn(column);
  }

  protected display(row: T, column: ListColumn<T>): string {
    return formatValue(cellValue(row, column), column);
  }

  protected avatar(row: T, column: ListColumn<T>): string {
    return initials(this.display(row, column));
  }

  protected status(row: T, column: ListColumn<T>): StatusOption | null {
    const value = cellValue(row, column);
    if (value === null || value === undefined || value === '') {
      return null;
    }
    return column.statuses?.[String(value)] ?? { label: String(value), tone: 'neutral' };
  }

  /** Amounts due stand out (mockup: non-zero money in semibold). */
  protected emphasized(row: T, column: ListColumn<T>): boolean {
    if (column.type !== 'money') {
      return false;
    }
    const value = Number(cellValue(row, column));
    return Number.isFinite(value) && value !== 0;
  }

  protected formatTotal(column: ListColumn<T>, total: string): string {
    return column.type === 'money' ? formatMoney(total) : formatNumber(total);
  }

  protected ariaSort(column: ListColumn<T>): 'ascending' | 'descending' | 'none' {
    const sort = this.sort();
    if (sort?.field !== column.key) {
      return 'none';
    }
    return sort.direction === 'asc' ? 'ascending' : 'descending';
  }

  protected sortBy(column: ListColumn<T>): void {
    const next = nextSort(this.sort(), column.key);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [SORT_QUERY_KEY]: toSortParam(next), [QUERY_KEYS.page]: null },
      queryParamsHandling: 'merge',
    });
  }

  protected isSelected(id: string): boolean {
    return this.selected().has(id);
  }

  protected toggleRow(id: string): void {
    this.selected.update((selected) => {
      const next = new Set(selected);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  }

  protected toggleAll(): void {
    this.selected.set(this.allSelected() ? new Set() : new Set(this.ids()));
  }

  protected clearSelection(): void {
    this.selected.set(new Set());
  }

  protected runBulkAction(action: BulkAction): void {
    const selected = this.selected();
    const rowId = this.rowId();
    const rows = this.visibleRows().filter((row) => selected.has(rowId(row)));
    this.bulkAction.emit({ action: action.id, ids: rows.map(rowId), rows });
  }

  protected toggleGroup(key: string): void {
    const collapsing = !this.collapsed().has(key);
    this.collapsed.update((collapsed) => {
      const next = new Set(collapsed);
      if (collapsing) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
    if (collapsing) {
      // Hidden rows leave the selection: a bulk action only acts on what the user sees.
      const rowId = this.rowId();
      const group = this.groups()?.find((candidate) => candidate.key === key);
      const hidden = new Set(group?.rows.map(rowId));
      this.selected.update((selected) => new Set([...selected].filter((id) => !hidden.has(id))));
    }
  }

  /** Parsed, so a link with a query string or fragment is not percent-encoded. */
  protected linkOf(row: T): UrlTree | null {
    const link = this.rowLink()?.(row);
    return link ? this.router.parseUrl(link) : null;
  }

  /** Row click → form. Clicks on the checkbox, the link itself or a button keep their role. */
  protected openRow(event: MouseEvent, row: T): void {
    const link = this.rowLink();
    const target = event.target instanceof Element ? event.target : null;
    if (!link || target?.closest('a, button, input, label, [data-select-cell]')) {
      return;
    }
    if (document.getSelection()?.toString()) {
      return; // the user is selecting text to copy it
    }
    void this.router.navigateByUrl(link(row));
  }
}
