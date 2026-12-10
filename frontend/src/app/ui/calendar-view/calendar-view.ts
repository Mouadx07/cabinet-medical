import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  Calendar,
  CalendarOptions,
  DatesSetArg,
  DayCellContentArg,
  DayHeaderContentArg,
  EventChangeArg,
  EventClickArg,
  EventContentArg,
  EventInput,
  EventMountArg,
  MoreLinkArg,
} from '@fullcalendar/core';
import frLocale from '@fullcalendar/core/locales/fr';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin, { DateClickArg } from '@fullcalendar/interaction';
import timeGridPlugin from '@fullcalendar/timegrid';
import {
  LucideArrowRight,
  LucideCalendarDays,
  LucideChevronLeft,
  LucideChevronRight,
  LucidePlus,
  LucideRotateCw,
  LucideTriangleAlert,
} from '@lucide/angular';

import { fr } from '../../i18n/fr';
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../buttons/button-classes';
import { SKELETON_DELAY_MS } from '../states/loading';
import { RiskBadge, RiskForecast } from '../risk-badge/risk-badge';
import { StatusBadge, StatusTone } from '../status-badge/status-badge';
import {
  ClosedRange,
  DEFAULT_HOURS,
  clinicToday,
  fromClinicWall,
  minutesBetween,
  toClinicWall,
  viewRange,
  wallDate,
  wallDay,
  wallTime,
} from './calendar-view.model';

export type CalendarMode = 'day' | 'week' | 'month';

/** Colour of an item; each one is a distinct token pair (styles/calendar.css). */
export type CalendarTone =
  'neutral' | 'info' | 'warning' | 'primary' | 'success' | 'danger' | 'muted';

/** One timed item of the calendar (an appointment). Times are ISO 8601 instants. */
export interface CalendarItem {
  readonly id: string;
  readonly start: string;
  readonly end: string;
  readonly title: string;
  /** Second line (type, doctor…). */
  readonly detail: string;
  /** Full sentence for screen readers. */
  readonly label: string;
  readonly tone: CalendarTone;
  /** Drag and resize allowed (EF-28). */
  readonly editable: boolean;
  /** Status pill shown on the item's card in the day panel. */
  readonly badge?: { readonly label: string; readonly tone: StatusTone };
  /**
   * No-show forecast (EF-74): the risk badge with its tooltip in the day panel, « Risque
   * moyen / élevé » on the block; `pending` while it loads. The `label` carries the sentence.
   */
  readonly risk?: RiskForecast | 'pending';
}

/** One entry of the colour legend under the calendar (EF-25 « couleur par statut »). */
export interface CalendarLegendEntry {
  readonly tone: CalendarTone;
  readonly label: string;
}

/** The period shown, after every navigation. `start` / `end` are inclusive days (D-48). */
export interface CalendarRange {
  readonly mode: CalendarMode;
  /** Day the view is centred on (`YYYY-MM-DD`). */
  readonly date: string;
  readonly start: string;
  readonly end: string;
}

/** An item dropped or resized (EF-28): `revert()` puts it back where it was. */
export interface CalendarMove {
  readonly id: string;
  readonly kind: 'move' | 'resize';
  readonly start: string;
  readonly minutes: number;
  readonly previousStart: string;
  readonly previousMinutes: number;
  readonly revert: () => void;
}

const VIEW_OF: Record<CalendarMode, string> = {
  day: 'timeGridDay',
  week: 'timeGridWeek',
  month: 'dayGridMonth',
};
const MODES: readonly CalendarMode[] = ['day', 'week', 'month'];
const TIME_FORMAT = { hour: '2-digit', minute: '2-digit', hour12: false } as const;
/** Day panel title, e.g. « vendredi 17 juillet » (wall-clock dates: read in UTC). */
const DAY_TITLE = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});
const WEEKDAY = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', timeZone: 'UTC' });

export function modeOf(viewType: string): CalendarMode {
  return viewType === 'dayGridMonth' ? 'month' : viewType === 'timeGridWeek' ? 'week' : 'day';
}

/**
 * FullCalendar events of the items and of the greyed closed times. The month view only
 * greys whole closed days; the day and week views grey every closed range.
 */
export function calendarEvents(
  items: readonly CalendarItem[],
  closed: readonly ClosedRange[],
  mode: CalendarMode,
): EventInput[] {
  const background: EventInput[] = closed
    .filter((range) => mode !== 'month' || range.wholeDay)
    .map((range) => ({
      start: range.start,
      end: range.end,
      allDay: mode === 'month',
      display: 'background',
      classNames: ['mc-closed'],
    }));
  const events: EventInput[] = items.map((item) => ({
    id: item.id,
    start: toClinicWall(item.start),
    end: toClinicWall(item.end),
    title: item.title,
    classNames: ['mc-event', `mc-event--${item.tone}`],
    startEditable: item.editable,
    durationEditable: item.editable,
    extendedProps: { item },
  }));
  return [...background, ...events];
}

function itemOf(arg: {
  event: { extendedProps: Record<string, unknown> };
}): CalendarItem | undefined {
  return arg.event.extendedProps['item'] as CalendarItem | undefined;
}

/** Our two-line content for appointments; greyed closed times keep the default (empty). */
function eventContent(arg: EventContentArg): { domNodes: Node[] } | true {
  const item = itemOf(arg);
  if (!item) return true;
  const wrapper = document.createElement('div');
  wrapper.className = 'mc-event__body';
  const dot = document.createElement('span');
  dot.className = 'mc-event__dot';
  dot.setAttribute('aria-hidden', 'true');
  const time = document.createElement('span');
  time.className = 'mc-event__time';
  time.textContent = arg.timeText;
  const title = document.createElement('span');
  title.className = 'mc-event__title';
  title.textContent = item.title;
  const detail = document.createElement('span');
  detail.className = 'mc-event__detail';
  detail.textContent = item.detail;
  wrapper.append(dot, time, title, detail);
  const risk = item.risk;
  if (risk && risk !== 'pending' && risk.level !== 'faible') {
    // Text, not a colour (WCAG 1.4.1); the full sentence is in the item's label.
    wrapper.append(span('mc-event__risk', fr.riskBadge.short[risk.level]));
  }
  return { domNodes: [wrapper] };
}

function span(className: string, text: string): HTMLSpanElement {
  const node = document.createElement('span');
  node.className = className;
  node.textContent = text;
  return node;
}

/** Column heads: « LUN » in the month grid, « LUN » over a large day number elsewhere. */
function dayHeaderContent(arg: DayHeaderContentArg): { domNodes: Node[] } {
  const weekday = span('mc-head__weekday', WEEKDAY.format(arg.date).replace('.', ''));
  if (arg.view.type === VIEW_OF.month) return { domNodes: [weekday] };
  const day = span('mc-head__day', String(arg.date.getUTCDate()));
  return { domNodes: [weekday, day] };
}

/**
 * Month cells: the day number alone (« 17 », not « 17 juil. »). Month view only: on the day
 * and week columns FullCalendar would draw it in a corner of every column.
 */
function dayCellContent(arg: DayCellContentArg): { domNodes: Node[] } {
  return { domNodes: [span('mc-day__number', String(arg.date.getUTCDate()))] };
}

/**
 * Calendar view of the kit (cahier §9.1, §9.3; EF-25 → EF-28): day, week and month views,
 * items coloured by tone, closed times greyed, drag and resize by 5 min, keyboard-focusable
 * items. Booking goes through the page's own action (« Nouveau rendez-vous »). Built on @fullcalendar/core and dressed
 * with our tokens only (styles/calendar.css). Times are shown in the clinic's zone
 * (calendar-view.model). States of §9.4: skeleton after 300 ms, error with « Réessayer »,
 * empty period with its action.
 */
@Component({
  selector: 'mc-calendar-view',
  imports: [
    LucideArrowRight,
    LucideCalendarDays,
    LucideChevronLeft,
    LucideChevronRight,
    LucidePlus,
    LucideRotateCw,
    LucideTriangleAlert,
    RiskBadge,
    StatusBadge,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="flex flex-col gap-4 xl:flex-row xl:items-start">
      <div
        class="min-w-0 flex-1 rounded-panel border border-border bg-surface"
        [attr.aria-busy]="loading()"
      >
        <div class="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 pt-4 pb-3">
          <h2
            class="min-w-40 font-display text-18 font-bold text-text first-letter:uppercase"
            data-testid="calendar-title"
            aria-live="polite"
          >
            {{ title() }}
          </h2>
          <div class="flex items-center gap-1">
            <button
              type="button"
              data-testid="calendar-prev"
              [class]="iconButtonClass"
              [attr.aria-label]="text.previous"
              (click)="go('prev')"
            >
              <svg lucideChevronLeft [size]="18" aria-hidden="true"></svg>
            </button>
            <button
              type="button"
              data-testid="calendar-today"
              class="rounded-chip px-2.5 py-1.5 text-13 font-semibold text-text hover:bg-bg"
              (click)="go('today')"
            >
              {{ text.today }}
            </button>
            <button
              type="button"
              data-testid="calendar-next"
              [class]="iconButtonClass"
              [attr.aria-label]="text.next"
              (click)="go('next')"
            >
              <svg lucideChevronRight [size]="18" aria-hidden="true"></svg>
            </button>
          </div>
          <div class="ml-auto flex flex-wrap items-center gap-3">
            <ng-content select="[calendarFilters]" />
            <div
              role="group"
              [attr.aria-label]="text.modes"
              class="inline-flex rounded-control bg-bg p-1"
            >
              @for (option of modes; track option) {
                <button
                  type="button"
                  [attr.data-testid]="'calendar-mode-' + option"
                  [attr.aria-pressed]="currentMode() === option"
                  class="rounded-chip px-3 py-1 text-13 font-semibold transition-colors"
                  [class]="
                    currentMode() === option
                      ? 'bg-surface text-text ring-1 ring-border'
                      : 'text-text-muted hover:text-text'
                  "
                  (click)="setMode(option)"
                >
                  {{ text.modeLabels[option] }}
                </button>
              }
            </div>
          </div>
        </div>

        @if (showEmpty()) {
          <div
            data-testid="calendar-empty"
            class="mx-5 mb-3 flex flex-wrap items-center gap-3 rounded-card bg-surface-muted px-4 py-2.5 text-sm"
          >
            <span class="text-text-muted">{{ emptyTitle() }}</span>
            @if (emptyActionLabel(); as label) {
              <button
                type="button"
                data-testid="calendar-empty-action"
                [class]="primaryClass"
                (click)="create.emit()"
              >
                <svg lucidePlus [size]="14" [strokeWidth]="2.5" aria-hidden="true"></svg>{{ label }}
              </button>
            }
          </div>
        }

        <div class="relative px-3 pb-3">
          <div #host class="mc-calendar" data-testid="calendar"></div>
          @if (error() && !loading()) {
            <div
              role="alert"
              data-testid="calendar-error"
              class="absolute inset-0 z-10 flex flex-col items-center justify-center rounded-b-panel bg-surface px-6 text-center"
            >
              <div
                class="mx-auto mb-3 flex size-11 items-center justify-center rounded-full bg-danger-tint text-danger"
                aria-hidden="true"
              >
                <svg lucideTriangleAlert [size]="22"></svg>
              </div>
              <p class="text-15 font-semibold text-text">{{ errorTitle() }}</p>
              <p class="mt-1 text-sm text-text-muted">{{ errorBody() ?? text.errorBody }}</p>
              <button
                type="button"
                data-testid="retry"
                [class]="secondaryClass + ' mt-5'"
                (click)="retry.emit()"
              >
                <svg lucideRotateCw [size]="14" aria-hidden="true"></svg>{{ text.retry }}
              </button>
            </div>
          } @else if (showSkeleton()) {
            <div
              data-testid="calendar-skeleton"
              class="absolute inset-0 z-10 grid grid-cols-7 content-start gap-2 rounded-b-panel bg-surface/80 p-5"
              aria-hidden="true"
            >
              @for (cell of skeletonCells; track cell) {
                <span class="block h-24 animate-pulse rounded-card bg-surface-muted"></span>
              }
            </div>
          }
        </div>

        @if (legend().length > 0) {
          <div
            class="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-5 py-3"
            data-testid="calendar-footer"
          >
            <ul
              class="flex flex-wrap items-center gap-x-4 gap-y-1.5"
              [attr.aria-label]="text.legend"
            >
              @for (entry of legend(); track entry.tone) {
                <li class="inline-flex items-center gap-1.5 text-12 text-text-muted">
                  <span
                    [class]="'mc-legend-dot mc-legend-dot--' + entry.tone"
                    aria-hidden="true"
                  ></span
                  >{{ entry.label }}
                </li>
              }
            </ul>
            <div class="ml-auto"><ng-content select="[calendarFooter]" /></div>
          </div>
        }
      </div>

      <aside
        class="flex flex-col rounded-panel border border-border bg-surface xl:sticky xl:top-4 xl:w-[22rem] xl:shrink-0"
        data-testid="calendar-day-panel"
        aria-labelledby="mc-calendar-day-title"
      >
        <div class="px-5 pt-5 pb-4">
          <h3
            id="mc-calendar-day-title"
            class="font-display text-18 font-bold text-text first-letter:uppercase"
            data-testid="calendar-day-title"
          >
            {{ dayTitle() }}
          </h3>
          <div class="mt-1 flex min-h-7 items-center gap-3">
            <p class="flex-1 text-13 text-text-muted" data-testid="calendar-day-count">
              @if (!loading() && !error()) {
                {{ dayCount()(dayItems().length) }}
              }
            </p>
            @if (currentMode() !== 'day') {
              <button
                type="button"
                data-testid="calendar-open-day"
                class="-mr-2 inline-flex shrink-0 items-center gap-1 rounded-chip px-2 py-1 text-13 font-semibold text-primary hover:bg-primary-tint"
                (click)="openDay()"
              >
                {{ text.openDay }}<svg lucideArrowRight [size]="14" aria-hidden="true"></svg>
              </button>
            }
          </div>
        </div>

        @if (error()) {
          <p class="px-5 pb-5 text-13 text-text-muted">{{ text.dayUnavailable }}</p>
        } @else if (loading()) {
          <ul class="flex flex-col gap-2 px-4 pb-4" aria-hidden="true">
            @for (line of [0, 1, 2]; track line) {
              <li class="h-[5.25rem] animate-pulse rounded-card bg-surface-muted"></li>
            }
          </ul>
        } @else if (dayItems().length === 0) {
          <div
            class="mx-4 mb-4 flex flex-col items-center rounded-card bg-surface-muted px-4 py-8 text-center"
            data-testid="calendar-day-empty"
          >
            <span
              class="mb-3 flex size-10 items-center justify-center rounded-full bg-surface text-text-muted"
              aria-hidden="true"
            >
              <svg lucideCalendarDays [size]="20"></svg>
            </span>
            <p class="text-sm text-text-muted">{{ dayEmpty() }}</p>
            @if (emptyActionLabel(); as label) {
              <button
                type="button"
                data-testid="calendar-day-create"
                [class]="secondaryClass + ' mt-4'"
                (click)="create.emit()"
              >
                <svg lucidePlus [size]="14" [strokeWidth]="2.5" aria-hidden="true"></svg>{{ label }}
              </button>
            }
          </div>
        } @else {
          <ul
            class="flex max-h-[44rem] flex-col gap-2 overflow-y-auto px-4 pb-4"
            data-testid="calendar-day-list"
          >
            @for (row of dayItems(); track row.item.id) {
              <li>
                <button
                  type="button"
                  data-testid="calendar-day-item"
                  class="group block w-full rounded-card border border-border bg-surface px-4 py-3 text-left transition-[border-color,box-shadow] duration-150 hover:border-border-strong hover:shadow-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transition-none"
                  [class.opacity-70]="row.item.tone === 'muted'"
                  [attr.aria-describedby]="descriptionId(row.item.id)"
                  (click)="itemOpen.emit(row.item.id)"
                >
                  <span class="flex items-center gap-2">
                    <span
                      [class]="'mc-legend-dot mc-legend-dot--' + row.item.tone"
                      aria-hidden="true"
                    ></span>
                    <span
                      class="font-display text-15 font-bold text-text tabular-nums"
                      data-testid="calendar-day-time"
                      >{{ row.start }}</span
                    >
                    <span class="text-12 text-text-muted tabular-nums">– {{ row.end }}</span>
                    @if (row.item.badge; as badge) {
                      <mc-status-badge class="ml-auto" [label]="badge.label" [tone]="badge.tone" />
                    }
                  </span>
                  <span
                    class="mt-1.5 block truncate text-sm font-semibold text-text"
                    [class.line-through]="row.item.tone === 'muted'"
                    >{{ row.item.title }}</span
                  >
                  <span class="mt-0.5 block truncate text-13 text-text-muted">{{
                    row.item.detail
                  }}</span>
                </button>
                <!--
                  The name is the visible text (WCAG 2.5.3); the full sentence (date, status,
                  forecast) is the description.
                -->
                <span class="sr-only" [id]="descriptionId(row.item.id)">{{ row.item.label }}</span>
                @if (row.item.risk; as risk) {
                  <!-- A sibling of the item's button: its own focus stop for the tooltip. -->
                  <mc-risk-badge
                    class="mt-1.5"
                    data-testid="calendar-day-risk"
                    [forecast]="risk === 'pending' ? null : risk"
                    [pending]="risk === 'pending'"
                  />
                }
              </li>
            }
          </ul>
        }
      </aside>
    </div>
    <p class="sr-only" aria-live="polite">{{ loading() ? text.loading : '' }}</p>
  `,
})
export class CalendarView {
  readonly items = input<readonly CalendarItem[]>([]);
  readonly closed = input<readonly ClosedRange[]>([]);
  /** First and last hour shown by the day and week views (`HH:MM:SS`). */
  readonly hours = input<{ min: string; max: string }>(DEFAULT_HOURS);
  readonly mode = input<CalendarMode>('week');
  /** Day the view is centred on (`YYYY-MM-DD`); empty = today. */
  readonly date = input('');
  readonly loading = input(false);
  readonly error = input(false);
  readonly errorTitle = input<string>(fr.calendarView.errorTitle);
  readonly errorBody = input<string | null>(null);
  readonly emptyTitle = input<string>(fr.calendarView.emptyTitle);
  readonly emptyActionLabel = input<string | null>(null);
  /** Colour legend under the grid; the footer (and its projected hint) shows only with one. */
  readonly legend = input<readonly CalendarLegendEntry[]>([]);
  /** Count line of the day panel (« 5 rendez-vous »). */
  readonly dayCount = input<(count: number) => string>(fr.calendarView.dayCount);
  readonly dayEmpty = input<string>(fr.calendarView.dayEmpty);

  readonly rangeChange = output<CalendarRange>();
  readonly itemOpen = output<string>();
  readonly itemMove = output<CalendarMove>();
  readonly create = output();
  readonly retry = output();

  protected readonly text = fr.calendarView;
  protected readonly modes = MODES;
  private static nextId = 0;
  private readonly idPrefix = `mc-calendar-${CalendarView.nextId++}`;
  protected descriptionId(id: string): string {
    return `${this.idPrefix}-item-${id}`;
  }
  protected readonly skeletonCells = Array.from({ length: 21 }, (_, index) => index);
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly iconButtonClass =
    'inline-flex size-8 items-center justify-center rounded-full text-text-muted hover:bg-bg hover:text-text';

  protected readonly title = signal('');
  protected readonly currentMode = signal<CalendarMode>('week');
  protected readonly showSkeleton = signal(false);
  protected readonly showEmpty = computed(
    () => !this.loading() && !this.error() && this.ready() && this.items().length === 0,
  );
  /** Day of the side panel (`YYYY-MM-DD`): the URL day, a clicked day, or today. */
  protected readonly selectedDay = signal(untracked(this.date) || clinicToday());
  protected readonly dayTitle = computed(() => DAY_TITLE.format(wallDay(this.selectedDay())));
  protected readonly dayItems = computed(() => {
    const day = this.selectedDay();
    return this.items()
      .map((item) => ({ item, start: toClinicWall(item.start), end: toClinicWall(item.end) }))
      .filter((row) => wallDate(row.start) === day)
      .sort((a, b) => a.start.getTime() - b.start.getTime())
      .map((row) => ({ item: row.item, start: wallTime(row.start), end: wallTime(row.end) }));
  });

  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private readonly ready = signal(false);
  private calendar: Calendar | null = null;
  private lastRange: CalendarRange | null = null;

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      this.calendar = new Calendar(this.host().nativeElement, this.options());
      this.calendar.render();
      this.ready.set(true);
    });
    destroyRef.onDestroy(() => this.calendar?.destroy());

    effect((onCleanup) => {
      if (!this.loading()) {
        this.showSkeleton.set(false);
        return;
      }
      const timer = setTimeout(() => this.showSkeleton.set(true), SKELETON_DELAY_MS);
      onCleanup(() => clearTimeout(timer));
    });

    // Items, closed times, hours or the mode changed: redraw, once. The hours widen to the
    // items: set apart, they redrew the whole grid a second time (T-58, ENF-14).
    effect(() => {
      if (!this.ready()) return;
      const events = calendarEvents(this.items(), this.closed(), this.currentMode());
      const { min, max } = this.hours();
      untracked(() => {
        const calendar = this.calendar;
        if (!calendar) return;
        calendar.batchRendering(() => {
          calendar.setOption('slotMinTime', min);
          calendar.setOption('slotMaxTime', max);
          calendar.removeAllEventSources();
          calendar.addEventSource(events);
        });
      });
    });

    // The parent moved the view (URL): follow it, unless it is already there.
    effect(() => {
      if (!this.ready()) return;
      const mode = this.mode();
      const date = this.date();
      untracked(() => {
        const calendar = this.calendar;
        if (!calendar) return;
        const target = date ? wallDay(date) : undefined;
        if (calendar.view.type !== VIEW_OF[mode]) {
          calendar.changeView(VIEW_OF[mode], target);
        } else if (target && wallDate(calendar.getDate()) !== date) {
          calendar.gotoDate(target);
        }
        if (date && date !== this.selectedDay()) {
          this.selectedDay.set(date);
          this.markSelected();
        }
      });
    });
  }

  protected go(where: 'prev' | 'next' | 'today'): void {
    if (where === 'prev') this.calendar?.prev();
    else if (where === 'next') this.calendar?.next();
    else this.selectDay(clinicToday());
  }

  protected setMode(mode: CalendarMode): void {
    this.calendar?.changeView(VIEW_OF[mode], wallDay(this.selectedDay()));
  }

  /** « Voir la journée »: the day view of the panel's day. */
  protected openDay(): void {
    this.setMode('day');
  }

  /**
   * A day clicked in the month grid, a day heading, or « Aujourd’hui »: the panel shows it
   * and the calendar moves there (the URL day follows through `rangeChange`).
   */
  protected selectDay(day: string): void {
    this.selectedDay.set(day);
    const calendar = this.calendar;
    if (!calendar) return;
    if (wallDate(calendar.getDate()) !== day) calendar.gotoDate(wallDay(day));
    this.markSelected();
    this.emitRange();
  }

  /** Highlights the panel's day now; the cell hooks keep it on FullCalendar's re-renders. */
  private markSelected(): void {
    const root = this.host().nativeElement;
    const day = this.selectedDay();
    for (const node of Array.from(root.querySelectorAll('.mc-selected'))) {
      node.classList.remove('mc-selected');
    }
    for (const node of Array.from(root.querySelectorAll(`[data-date="${day}"]`))) {
      if (node.matches('.fc-daygrid-day, .fc-col-header-cell, .fc-timegrid-col')) {
        node.classList.add('mc-selected');
      }
    }
  }

  private selectedClass(date: Date): string[] {
    return wallDate(date) === untracked(this.selectedDay) ? ['mc-selected'] : [];
  }

  /** Emits the period with the calendar's current day, once per change. */
  private emitRange(): void {
    const range = this.lastRange;
    const calendar = this.calendar;
    if (!range || !calendar) return;
    const date = wallDate(calendar.getDate());
    if (date === range.date) return;
    this.lastRange = { ...range, date };
    this.rangeChange.emit(this.lastRange);
  }

  private options(): CalendarOptions {
    const date = untracked(this.date);
    const { min, max } = untracked(this.hours);
    return {
      plugins: [dayGridPlugin, timeGridPlugin, interactionPlugin],
      locale: frLocale,
      // Wall-clock mode: the UTC fields of every date are the clinic's clock (RG-29).
      timeZone: 'UTC',
      now: () => toClinicWall(new Date()),
      initialView: VIEW_OF[untracked(this.mode)],
      initialDate: date ? wallDay(date) : toClinicWall(new Date()),
      headerToolbar: false,
      // Every view grows with its hours (opening hours only): no inner scroll bars.
      height: 'auto',
      firstDay: 1,
      // Only the weeks of the month: 4 to 6 rows, never more than 42 days (D-48).
      fixedWeekCount: false,
      allDaySlot: false,
      nowIndicator: true,
      navLinks: true,
      navLinkDayClick: (day: Date) => this.selectDay(wallDate(day)),
      dayMaxEvents: 2,
      // Side by side, at most 2 abreast in a week column: the rest behind « +N » (and in the
      // day panel).
      slotEventOverlap: false,
      eventMaxStack: 2,
      views: { timeGridDay: { eventMaxStack: 8 }, dayGridMonth: { dayCellContent } },
      moreLinkContent: (arg: { num: number }) => this.text.more(arg.num),
      moreLinkClick: (arg: MoreLinkArg) => {
        if (arg.view.type !== VIEW_OF.month) return 'popover';
        // Month grid: the day panel lists them all (the same view at that day = no popover).
        this.selectDay(wallDate(arg.date));
        return VIEW_OF.month;
      },
      dayHeaderContent,
      dayCellClassNames: (arg: { date: Date }) => this.selectedClass(arg.date),
      dayHeaderClassNames: (arg: { date: Date }) => this.selectedClass(arg.date),
      dateClick: (arg: DateClickArg) => {
        if (arg.view.type === VIEW_OF.month) this.selectDay(wallDate(arg.date));
      },
      slotDuration: '00:30:00',
      snapDuration: '00:05:00',
      slotLabelInterval: '01:00',
      slotLabelFormat: TIME_FORMAT,
      eventTimeFormat: TIME_FORMAT,
      // Start time only on the block; the full range is in its label and its detail.
      displayEventEnd: false,
      slotMinTime: min,
      slotMaxTime: max,
      selectable: false,
      editable: false,
      eventInteractive: true,
      eventContent,
      eventDidMount: (arg: EventMountArg) => {
        const item = itemOf(arg);
        if (!item) return;
        arg.el.setAttribute('aria-label', item.label);
        // The month chips show only the time: the full sentence on hover.
        arg.el.title = item.label;
        arg.el.dataset['testid'] = 'calendar-item';
        arg.el.dataset['id'] = item.id;
      },
      datesSet: (arg: DatesSetArg) => this.onDatesSet(arg),
      eventClick: (arg: EventClickArg) => {
        arg.jsEvent.preventDefault();
        this.itemOpen.emit(arg.event.id);
      },
      eventDrop: (arg: EventChangeArg) => this.onChange(arg, 'move'),
      eventResize: (arg: EventChangeArg) => this.onChange(arg, 'resize'),
    };
  }

  private onDatesSet(arg: DatesSetArg): void {
    const mode = modeOf(arg.view.type);
    this.currentMode.set(mode);
    this.title.set(arg.view.title);
    const date = wallDate(this.calendar?.getDate() ?? arg.start);
    this.selectedDay.set(date);
    // FullCalendar draws the new dates after this hook.
    setTimeout(() => this.markSelected());
    const { start, end } = viewRange(arg.view.activeStart, arg.view.activeEnd);
    this.lastRange = { mode, date, start, end };
    this.rangeChange.emit(this.lastRange);
  }

  private onChange(arg: EventChangeArg, kind: 'move' | 'resize'): void {
    const { event, oldEvent } = arg;
    if (!event.start || !event.end || !oldEvent.start || !oldEvent.end) {
      arg.revert();
      return;
    }
    this.itemMove.emit({
      id: event.id,
      kind,
      start: fromClinicWall(event.start),
      minutes: minutesBetween(event.start, event.end),
      previousStart: fromClinicWall(oldEvent.start),
      previousMinutes: minutesBetween(oldEvent.start, oldEvent.end),
      revert: () => arg.revert(),
    });
  }
}
