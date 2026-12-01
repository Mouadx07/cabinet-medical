import {
  CdkDrag,
  CdkDragDrop,
  CdkDragPlaceholder,
  CdkDropList,
  CdkDropListGroup,
} from '@angular/cdk/drag-drop';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Directive,
  ElementRef,
  Injector,
  TemplateRef,
  afterNextRender,
  computed,
  contentChild,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideInbox, LucidePlus, LucideRotateCw, LucideTriangleAlert } from '@lucide/angular';
import { Observable, firstValueFrom, isObservable } from 'rxjs';

import { asApiError } from '../../core/http/api-error';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../buttons/button-classes';
import { SKELETON_DELAY_MS } from '../states/loading';
import {
  KANBAN_DOT_CLASS,
  KanbanColumn,
  KanbanMove,
  KanbanTone,
  adjacentColumn,
  buildBoard,
} from './kanban-view.model';

/** What the card template receives: the record, a way to move it, and its pending state. */
export interface KanbanCardContext<T> {
  readonly $implicit: T;
  /** Moves the card to a column through the same flow as a drop (« Marquer arrivé »). */
  readonly move: (to: string) => void;
  /** A transition of this card is waiting for the server. */
  readonly pending: boolean;
}

/**
 * Card template slot: `<ng-template [mcKanbanCard]="cards" let-card let-move="move">`.
 * Binding the cards only types `let-card` (strict templates); a bare `mcKanbanCard`
 * also works.
 */
@Directive({ selector: 'ng-template[mcKanbanCard]' })
export class KanbanCardTemplate<T> {
  readonly mcKanbanCard = input<readonly T[] | ''>('');
  readonly template = inject<TemplateRef<KanbanCardContext<T>>>(TemplateRef);

  /** Types the template variables; only read by the template type-checker. */
  static ngTemplateContextGuard<T>(
    directive: KanbanCardTemplate<T>,
    context: unknown,
  ): context is KanbanCardContext<T> {
    return directive instanceof KanbanCardTemplate && typeof context === 'object';
  }
}

/**
 * Asks the server to move a card. Resolves (or completes) on success, fails with the
 * API error on refusal (409 for a transition not in the diagram, RG-12, or a stale
 * version). Send the request with `silentErrors()`: the kanban shows the refusal toast
 * itself, the error interceptor must not show a second one.
 */
export type KanbanTransition<T> = (move: KanbanMove<T>) => Observable<unknown> | Promise<unknown>;

let nextId = 0;

const STATE_ICON_CLASS =
  'mx-auto mb-3 flex size-12 items-center justify-center rounded-card bg-primary-tint text-primary';
const SKELETON_CARDS = [0, 1];

/**
 * Kanban view of the kit (cahier §9.3): columns by a field, a card template slot (avatar,
 * coloured tags, status: see `mc-kanban-card`), drag between columns calling a
 * transition API, with an optimistic move rolled back with a toast when the server
 * refuses (409), and the card count of each column. Keyboard: Alt + → / ← moves the
 * focused card to the next / previous column. States of §9.4: skeleton after 300 ms,
 * error with « Réessayer », empty board with its action, precise success toast.
 */
@Component({
  selector: 'mc-kanban-view',
  imports: [
    CdkDrag,
    CdkDragPlaceholder,
    CdkDropList,
    CdkDropListGroup,
    LucideInbox,
    LucidePlus,
    LucideRotateCw,
    LucideTriangleAlert,
    NgTemplateOutlet,
    RouterLink,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @if (error() && !loading()) {
      <div
        role="alert"
        data-testid="kanban-error"
        class="rounded-panel border border-border bg-surface px-6 py-12 text-center"
      >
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
      <div
        data-testid="kanban-empty"
        class="rounded-panel border border-border bg-surface px-6 py-12 text-center"
      >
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
      <div
        role="region"
        [attr.aria-label]="caption()"
        [attr.aria-busy]="loading()"
        class="relative overflow-x-auto pb-1"
      >
        <div
          cdkDropListGroup
          data-testid="kanban-board"
          class="grid items-start gap-4"
          [style.grid-template-columns]="gridColumns()"
        >
          @for (lane of board(); track lane.column.key) {
            <section
              data-testid="kanban-column"
              [attr.data-column]="lane.column.key"
              [attr.aria-labelledby]="headingId(lane.column.key)"
              class="flex flex-col gap-2.5 rounded-panel bg-surface-muted p-3"
            >
              <div class="flex items-center gap-2 px-1 py-0.5">
                <span [class]="dotClass(lane.column.tone)" aria-hidden="true"></span>
                <h2 [id]="headingId(lane.column.key)" class="text-14 font-bold text-text">
                  {{ lane.column.label }}
                  <span class="sr-only">{{ text.count(lane.cards.length) }}</span>
                </h2>
                <span
                  data-testid="column-count"
                  aria-hidden="true"
                  class="ms-auto rounded-pill bg-surface px-2.5 py-0.5 text-12 font-semibold text-text-muted tabular-nums"
                  >{{ showSkeleton() ? '–' : lane.cards.length }}</span
                >
              </div>
              @if (showSkeleton()) {
                @for (line of skeletonCards; track line) {
                  <div
                    data-testid="skeleton-card"
                    class="flex flex-col gap-3 rounded-card bg-surface p-3.5"
                  >
                    <span [class]="skeletonClass + ' h-[34px] w-2/3'"></span>
                    <span [class]="skeletonClass + ' h-4 w-1/3'"></span>
                  </div>
                }
              } @else {
                <ul
                  cdkDropList
                  cdkDropListSortingDisabled
                  [cdkDropListData]="lane.column.key"
                  [cdkDropListDisabled]="!transition()"
                  [cdkDropListEnterPredicate]="enterPredicate"
                  (cdkDropListDropped)="onDrop($event)"
                  data-testid="kanban-list"
                  class="flex min-h-16 flex-col gap-2.5"
                  [attr.aria-labelledby]="headingId(lane.column.key)"
                >
                  @for (card of lane.cards; track cardId()(card)) {
                    <li
                      cdkDrag
                      [cdkDragData]="card"
                      [cdkDragDisabled]="!transition() || isPending(card)"
                      cdkDragPreviewClass="shadow-overlay"
                      data-testid="kanban-card"
                      [attr.data-card-id]="cardId()(card)"
                      [attr.tabindex]="0"
                      [attr.aria-label]="cardLabel()(card)"
                      [attr.aria-describedby]="transition() ? hintId : null"
                      [attr.aria-busy]="isPending(card)"
                      class="rounded-card bg-surface p-3.5 transition-[translate,box-shadow,opacity] duration-fast hover:-translate-y-px hover:shadow-hover"
                      [class.cursor-grab]="transition() && !isPending(card)"
                      [class.opacity-60]="isPending(card)"
                      (keydown)="onCardKey($event, card)"
                    >
                      <div
                        *cdkDragPlaceholder
                        class="min-h-24 rounded-card border-2 border-dashed border-border-strong"
                      ></div>
                      @if (cardTemplate(); as slot) {
                        <ng-container
                          [ngTemplateOutlet]="slot.template"
                          [ngTemplateOutletContext]="context(card)"
                        />
                      } @else {
                        <span class="text-14 font-semibold text-text">{{ cardLabel()(card) }}</span>
                      }
                    </li>
                  } @empty {
                    <li
                      data-testid="column-empty"
                      class="flex min-h-16 items-center justify-center rounded-card border border-dashed border-border-strong px-3 text-13 text-text-muted"
                    >
                      {{ text.emptyColumn }}
                    </li>
                  }
                </ul>
              }
            </section>
          }
        </div>
      </div>
    }
    <p [id]="hintId" class="sr-only">{{ text.keyboardHint }}</p>
    <p class="sr-only" aria-live="polite" data-testid="kanban-announcer">{{ announcement() }}</p>
  `,
})
export class KanbanView<T> {
  /** Accessible name of the board (« Salle d’attente du jour »). */
  readonly caption = input.required<string>();
  readonly columns = input.required<readonly KanbanColumn[]>();
  readonly cards = input<readonly T[]>([]);
  readonly cardId = input.required<(card: T) => string>();
  /** Names the card for screen readers and in the announcements (patient's name). */
  readonly cardLabel = input.required<(card: T) => string>();
  /** Raw value of the grouping field: the key of the card's column. */
  readonly columnOf = input.required<(card: T) => string>();
  /** Server call of a move; `null` = read-only board (no drag). */
  readonly transition = input<KanbanTransition<T> | null>(null);
  /**
   * Client hint of the allowed targets (dragging over a refused column does nothing).
   * The server stays the authority: a move it refuses is rolled back anyway (RG-12).
   */
  readonly canDrop = input<((move: KanbanMove<T>) => boolean) | null>(null);
  /** Precise success toast (« Rendez-vous de M. Amrani marqué arrivé »); none when null. */
  readonly movedMessage = input<((move: KanbanMove<T>) => string) | null>(null);
  readonly loading = input(false);
  readonly error = input(false);
  readonly errorTitle = input<string>(fr.kanbanView.errorTitle);
  readonly emptyTitle = input.required<string>();
  readonly emptyBody = input('');
  readonly emptyActionLabel = input<string | null>(null);
  readonly emptyActionLink = input<string | null>(null);

  /** A move the server accepted (the screen refreshes its data). */
  readonly moved = output<KanbanMove<T>>();
  readonly retry = output();
  readonly create = output();

  protected readonly cardTemplate = contentChild<KanbanCardTemplate<T>>(KanbanCardTemplate);

  protected readonly text = fr.kanbanView;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly stateIconClass = STATE_ICON_CLASS;
  protected readonly skeletonCards = SKELETON_CARDS;
  protected readonly skeletonClass = 'block animate-pulse rounded-chip bg-surface-muted';
  private readonly uid = `mc-kanban-${nextId++}`;
  protected readonly hintId = `${this.uid}-hint`;

  private readonly notifications = inject(NotificationService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  /** Moves waiting for the server: card id → target column. */
  private readonly pending = signal<ReadonlyMap<string, string>>(new Map());
  /** Accepted moves, kept until the next `cards` (the server's state then wins). */
  private readonly settled = linkedSignal<readonly T[], ReadonlyMap<string, string>>({
    source: this.cards,
    computation: () => new Map(),
  });

  protected readonly board = computed(() =>
    buildBoard(
      this.cards(),
      this.columns(),
      this.cardId(),
      this.columnOf(),
      new Map([...this.settled(), ...this.pending()]),
    ),
  );
  protected readonly gridColumns = computed(
    () => `repeat(${this.columns().length}, minmax(250px, 1fr))`,
  );
  protected readonly isEmpty = computed(
    () => !this.loading() && this.board().every((lane) => lane.cards.length === 0),
  );
  protected readonly announcement = signal('');
  protected readonly showSkeleton = signal(false);

  /** CDK predicate: a column accepts a card only if `canDrop` allows the move. */
  protected readonly enterPredicate = (drag: CdkDrag<T>, drop: CdkDropList<string>): boolean =>
    this.allows(drag.data, drop.data);

  constructor() {
    // Skeletons only when a load lasts > 300 ms (cahier §9.4); the board stays until then.
    effect((onCleanup) => {
      if (!this.loading()) {
        this.showSkeleton.set(false);
        return;
      }
      const timer = setTimeout(() => this.showSkeleton.set(true), SKELETON_DELAY_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  protected headingId(key: string): string {
    return `${this.uid}-col-${key}`;
  }

  protected dotClass(tone: KanbanTone | undefined): string {
    return `size-2.5 shrink-0 rounded-full ${KANBAN_DOT_CLASS[tone ?? 'neutral']}`;
  }

  protected isPending(card: T): boolean {
    return this.pending().has(this.cardId()(card));
  }

  protected context(card: T): KanbanCardContext<T> {
    return {
      $implicit: card,
      move: (to: string) => this.move(card, to),
      pending: this.isPending(card),
    };
  }

  protected onDrop(event: CdkDragDrop<string, string, T>): void {
    this.move(event.item.data, event.container.data);
  }

  /** Alt + → / ← on a focused card: next / previous column (keyboard use, ENF-19). */
  protected onCardKey(event: KeyboardEvent, card: T): void {
    if (!event.altKey || event.target !== event.currentTarget) {
      return;
    }
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) {
      return;
    }
    event.preventDefault();
    const to = adjacentColumn(this.columns(), this.currentColumn(card), step);
    if (to !== null) {
      this.move(card, to, true);
    }
  }

  /**
   * Optimistic move: the card shows in its target at once, disabled while the server
   * answers; a refusal puts it back in its column with the API's message in a toast.
   */
  move(card: T, to: string, viaKeyboard = false): void {
    const transition = this.transition();
    const id = this.cardId()(card);
    const from = this.currentColumn(card);
    if (
      !transition ||
      from === to ||
      this.pending().has(id) ||
      !this.columns().some((column) => column.key === to) ||
      !this.allows(card, to)
    ) {
      return;
    }
    const move: KanbanMove<T> = { card, from, to };
    this.pending.update((pending) => new Map(pending).set(id, to));
    this.announcement.set(this.text.moving(this.cardLabel()(card), this.columnLabel(to)));
    if (viaKeyboard) {
      this.focusCard(id);
    }
    let request: Promise<unknown>;
    try {
      const result = transition(move);
      request = isObservable(result)
        ? firstValueFrom(result, { defaultValue: undefined })
        : Promise.resolve(result);
    } catch (error: unknown) {
      request = Promise.reject(error);
    }
    request.then(
      () => this.accept(id, move),
      (error: unknown) => this.refuse(id, move, error, viaKeyboard),
    );
  }

  private accept(id: string, move: KanbanMove<T>): void {
    this.settled.update((settled) => new Map(settled).set(id, move.to));
    this.pending.update((pending) => this.without(pending, id));
    const message =
      this.movedMessage()?.(move) ??
      this.text.moved(this.cardLabel()(move.card), this.columnLabel(move.to));
    this.announcement.set(message);
    if (this.movedMessage()) {
      this.notifications.success(message);
    }
    this.moved.emit(move);
  }

  private refuse(id: string, move: KanbanMove<T>, error: unknown, viaKeyboard: boolean): void {
    this.pending.update((pending) => this.without(pending, id));
    const apiError = asApiError(error);
    // 401: the session-expired flow takes over (T-12); no toast on top of its dialog.
    if (apiError.status !== 401) {
      this.notifications.error(apiError.message);
    }
    this.announcement.set(
      this.text.rolledBack(this.cardLabel()(move.card), this.columnLabel(move.from)),
    );
    if (viaKeyboard) {
      this.focusCard(id);
    }
  }

  private without(map: ReadonlyMap<string, string>, id: string): ReadonlyMap<string, string> {
    const next = new Map(map);
    next.delete(id);
    return next;
  }

  private currentColumn(card: T): string {
    const id = this.cardId()(card);
    return this.pending().get(id) ?? this.settled().get(id) ?? this.columnOf()(card);
  }

  private allows(card: T, to: string): boolean {
    const canDrop = this.canDrop();
    const from = this.currentColumn(card);
    return from === to || !canDrop || canDrop({ card, from, to });
  }

  private columnLabel(key: string): string {
    return this.columns().find((column) => column.key === key)?.label ?? key;
  }

  /** The card's element is re-created in its new column: give it the focus back. */
  private focusCard(id: string): void {
    afterNextRender(
      () => {
        const cards = this.host.nativeElement.querySelectorAll<HTMLElement>('[data-card-id]');
        [...cards].find((element) => element.dataset['cardId'] === id)?.focus();
      },
      { injector: this.injector },
    );
  }
}
