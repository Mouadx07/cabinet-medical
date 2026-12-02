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
  DateSelectArg,
  DatesSetArg,
  EventChangeArg,
  EventClickArg,
  EventContentArg,
  EventInput,
  EventMountArg,
} from '@fullcalendar/core';
import frLocale from '@fullcalendar/core/locales/fr';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin from '@fullcalendar/interaction';
import timeGridPlugin from '@fullcalendar/timegrid';
import {
  LucideChevronLeft,
  LucideChevronRight,
  LucidePlus,
  LucideRotateCw,
  LucideTriangleAlert,
} from '@lucide/angular';

import { fr } from '../../i18n/fr';
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../buttons/button-classes';
import { SKELETON_DELAY_MS } from '../states/loading';
import {
  ClosedRange,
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
}

/** The period shown, after every navigation. `start` / `end` are inclusive days (D-48). */
export interface CalendarRange {
  readonly mode: CalendarMode;
  /** Day the view is centred on (`YYYY-MM-DD`). */
  readonly date: string;
  readonly start: string;
  readonly end: string;
}

/** A free slot clicked or swept in the day or week view (EF-26). */
export interface CalendarSlot {
  readonly start: string;
  readonly minutes: number;
  readonly date: string;
  readonly time: string;
  /** Where the quick popover is anchored (viewport coordinates). */
  readonly anchor: { readonly x: number; readonly y: number };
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
  const time = document.createElement('span');
  time.className = 'mc-event__time';
  time.textContent = arg.timeText;
  const title = document.createElement('span');
  title.className = 'mc-event__title';
  title.textContent = item.title;
  const detail = document.createElement('span');
  detail.className = 'mc-event__detail';
  detail.textContent = item.detail;
  wrapper.append(time, title, detail);
  return { domNodes: [wrapper] };
}

/**
 * Calendar view of the kit (cahier §9.1, §9.3; EF-25 → EF-28): day, week and month views,
 * items coloured by tone, closed times greyed, click or sweep a free slot to create, drag
 * and resize by 5 min, keyboard-focusable items. Built on @fullcalendar/core and dressed
 * with our tokens only (styles/calendar.css). Times are shown in the clinic's zone
 * (calendar-view.model). States of §9.4: skeleton after 300 ms, error with « Réessayer »,
 * empty period with its action.
 */
@Component({
  selector: 'mc-calendar-view',
  imports: [LucideChevronLeft, LucideChevronRight, LucidePlus, LucideRotateCw, LucideTriangleAlert],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="rounded-panel border border-border bg-surface" [attr.aria-busy]="loading()">
      <div class="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <div class="flex items-center gap-1">
          <button
            type="button"
            data-testid="calendar-prev"
            [class]="iconButtonClass"
            [attr.aria-label]="text.previous"
            (click)="go('prev')"
          >
            <svg lucideChevronLeft [size]="16" aria-hidden="true"></svg>
          </button>
          <button
            type="button"
            data-testid="calendar-today"
            [class]="secondaryClass"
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
            <svg lucideChevronRight [size]="16" aria-hidden="true"></svg>
          </button>
        </div>
        <h2
          class="min-w-0 flex-1 font-display text-16 font-bold text-text first-letter:uppercase"
          data-testid="calendar-title"
          aria-live="polite"
        >
          {{ title() }}
        </h2>
        <div
          role="group"
          [attr.aria-label]="text.modes"
          class="inline-flex rounded-control border border-border-strong p-0.5"
        >
          @for (option of modes; track option) {
            <button
              type="button"
              [attr.data-testid]="'calendar-mode-' + option"
              [attr.aria-pressed]="currentMode() === option"
              class="rounded-chip px-3 py-1 text-13 font-medium"
              [class]="
                currentMode() === option
                  ? 'bg-primary-tint text-primary'
                  : 'text-text-muted hover:bg-bg hover:text-text'
              "
              (click)="setMode(option)"
            >
              {{ text.modeLabels[option] }}
            </button>
          }
        </div>
      </div>

      @if (showEmpty()) {
        <div
          data-testid="calendar-empty"
          class="flex flex-wrap items-center gap-3 border-b border-border bg-surface-muted px-4 py-2.5 text-sm"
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

      <div class="relative">
        <div #host class="mc-calendar" data-testid="calendar"></div>
        @if (error() && !loading()) {
          <div
            role="alert"
            data-testid="calendar-error"
            class="absolute inset-0 z-10 flex flex-col items-center justify-center bg-surface px-6 text-center"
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
            class="absolute inset-0 z-10 flex flex-col gap-3 bg-surface/80 p-6"
            aria-hidden="true"
          >
            @for (line of skeletonLines; track line) {
              <span class="block h-6 animate-pulse rounded-chip bg-surface-muted"></span>
            }
          </div>
        }
      </div>
    </div>
    <p class="sr-only" aria-live="polite">{{ loading() ? text.loading : '' }}</p>
  `,
})
export class CalendarView {
  readonly items = input<readonly CalendarItem[]>([]);
  readonly closed = input<readonly ClosedRange[]>([]);
  /** First and last hour shown by the day and week views (`HH:MM:SS`). */
  readonly hours = input<{ min: string; max: string }>({ min: '07:00:00', max: '21:00:00' });
  readonly mode = input<CalendarMode>('week');
  /** Day the view is centred on (`YYYY-MM-DD`); empty = today. */
  readonly date = input('');
  /** Free slots can be clicked or swept (create right). */
  readonly selectable = input(false);
  readonly loading = input(false);
  readonly error = input(false);
  readonly errorTitle = input<string>(fr.calendarView.errorTitle);
  readonly errorBody = input<string | null>(null);
  readonly emptyTitle = input<string>(fr.calendarView.emptyTitle);
  readonly emptyActionLabel = input<string | null>(null);

  readonly rangeChange = output<CalendarRange>();
  readonly slotSelect = output<CalendarSlot>();
  readonly itemOpen = output<string>();
  readonly itemMove = output<CalendarMove>();
  readonly create = output();
  readonly retry = output();

  protected readonly text = fr.calendarView;
  protected readonly modes = MODES;
  protected readonly skeletonLines = [0, 1, 2, 3, 4, 5];
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly iconButtonClass =
    'inline-flex size-8 items-center justify-center rounded-chip text-text-muted hover:bg-bg hover:text-text';

  protected readonly title = signal('');
  protected readonly currentMode = signal<CalendarMode>('week');
  protected readonly showSkeleton = signal(false);
  protected readonly showEmpty = computed(
    () => !this.loading() && !this.error() && this.ready() && this.items().length === 0,
  );

  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private readonly ready = signal(false);
  private calendar: Calendar | null = null;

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

    // Items, closed times or the mode changed: redraw the events.
    effect(() => {
      if (!this.ready()) return;
      const events = calendarEvents(this.items(), this.closed(), this.currentMode());
      untracked(() => {
        const calendar = this.calendar;
        if (!calendar) return;
        calendar.batchRendering(() => {
          calendar.removeAllEventSources();
          calendar.addEventSource(events);
        });
      });
    });

    effect(() => {
      if (!this.ready()) return;
      const { min, max } = this.hours();
      const selectable = this.selectable();
      untracked(() => {
        const calendar = this.calendar;
        if (!calendar) return;
        calendar.setOption('slotMinTime', min);
        calendar.setOption('slotMaxTime', max);
        calendar.setOption('selectable', selectable);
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
      });
    });
  }

  /** Removes the highlighted selection (after the quick popover closed). */
  clearSelection(): void {
    this.calendar?.unselect();
  }

  protected go(where: 'prev' | 'next' | 'today'): void {
    if (where === 'prev') this.calendar?.prev();
    else if (where === 'next') this.calendar?.next();
    else this.calendar?.gotoDate(toClinicWall(new Date()));
  }

  protected setMode(mode: CalendarMode): void {
    this.calendar?.changeView(VIEW_OF[mode]);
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
      height: 760,
      firstDay: 1,
      fixedWeekCount: true,
      allDaySlot: false,
      nowIndicator: true,
      navLinks: true,
      dayMaxEvents: 4,
      slotDuration: '00:30:00',
      snapDuration: '00:05:00',
      slotLabelInterval: '01:00',
      slotLabelFormat: TIME_FORMAT,
      eventTimeFormat: TIME_FORMAT,
      // Start time only on the block; the full range is in its label and its detail.
      displayEventEnd: false,
      slotMinTime: min,
      slotMaxTime: max,
      scrollTime: '08:00:00',
      selectable: untracked(this.selectable),
      selectMirror: true,
      unselectAuto: false,
      editable: false,
      eventInteractive: true,
      eventContent,
      eventDidMount: (arg: EventMountArg) => {
        const item = itemOf(arg);
        if (!item) return;
        arg.el.setAttribute('aria-label', item.label);
        arg.el.dataset['testid'] = 'calendar-item';
        arg.el.dataset['id'] = item.id;
      },
      datesSet: (arg: DatesSetArg) => this.onDatesSet(arg),
      select: (arg: DateSelectArg) => this.onSelect(arg),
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
    const { start, end } = viewRange(arg.view.activeStart, arg.view.activeEnd);
    this.rangeChange.emit({
      mode,
      date: wallDate(this.calendar?.getDate() ?? arg.start),
      start,
      end,
    });
  }

  private onSelect(arg: DateSelectArg): void {
    if (arg.allDay) {
      // Month view: open the day to choose the time.
      this.calendar?.unselect();
      this.calendar?.changeView(VIEW_OF.day, arg.start);
      return;
    }
    const mouse = arg.jsEvent as MouseEvent | null;
    const rect = (mouse?.target as Element | null)?.getBoundingClientRect();
    const anchor =
      mouse && typeof mouse.clientX === 'number'
        ? { x: mouse.clientX, y: mouse.clientY }
        : { x: rect?.left ?? 0, y: rect?.top ?? 0 };
    this.slotSelect.emit({
      start: fromClinicWall(arg.start),
      minutes: minutesBetween(arg.start, arg.end),
      date: wallDate(arg.start),
      time: wallTime(arg.start),
      anchor,
    });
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
