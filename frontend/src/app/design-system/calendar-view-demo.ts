import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { NotificationService } from '../core/notifications/notification.service';
import { fr } from '../i18n/fr';
import {
  CalendarItem,
  CalendarMove,
  CalendarTone,
  CalendarView,
} from '../ui/calendar-view/calendar-view';
import {
  OpeningDay,
  addDays,
  closedRanges,
  toClinicWall,
  visibleHours,
  wallTime,
} from '../ui/calendar-view/calendar-view.model';

type DemoCalendarState = 'data' | 'loading' | 'empty' | 'error';

/** A fixed week of July 2025 (Casablanca at UTC+1), so the demo never depends on today. */
const MONDAY = '2025-07-14';
const STATUS_LABELS = fr.pages.agenda.statuses;

/** One fictitious appointment per status tone (EF-25). */
const DEMO_ITEMS: readonly {
  day: number;
  hour: string;
  minutes: number;
  title: string;
  tone: CalendarTone;
  status: keyof typeof STATUS_LABELS;
}[] = [
  {
    day: 0,
    hour: '08:00',
    minutes: 20,
    title: 'Youssef Amrani',
    tone: 'neutral',
    status: 'scheduled',
  },
  {
    day: 0,
    hour: '09:00',
    minutes: 30,
    title: 'Khadija Bennis',
    tone: 'info',
    status: 'confirmed',
  },
  { day: 1, hour: '08:30', minutes: 20, title: 'Omar Idrissi', tone: 'warning', status: 'arrived' },
  {
    day: 1,
    hour: '10:00',
    minutes: 40,
    title: 'Salma Tazi',
    tone: 'primary',
    status: 'in_consultation',
  },
  { day: 2, hour: '13:20', minutes: 20, title: 'Hicham Alaoui', tone: 'success', status: 'done' },
  { day: 3, hour: '08:00', minutes: 10, title: 'Nadia Chraibi', tone: 'danger', status: 'no_show' },
  { day: 4, hour: '14:00', minutes: 20, title: 'Rachid Fassi', tone: 'muted', status: 'cancelled' },
];

function demoItems(): CalendarItem[] {
  return DEMO_ITEMS.map((row, index) => {
    const start = new Date(`${addDays(MONDAY, row.day)}T${row.hour}:00Z`);
    const end = new Date(start.getTime() + row.minutes * 60_000);
    const locked = row.tone === 'success' || row.tone === 'danger' || row.tone === 'muted';
    return {
      id: `demo-${index}`,
      start: start.toISOString(),
      end: end.toISOString(),
      title: row.title,
      detail: STATUS_LABELS[row.status],
      label: `${row.title}, ${STATUS_LABELS[row.status]}`,
      tone: row.tone,
      editable: !locked,
    };
  });
}

/** Open 09:00–13:00 and 14:00–18:00 (UTC 08–12 and 13–17 in July), Sunday closed. */
const DEMO_DAYS: OpeningDay[] = Array.from({ length: 7 }, (_, day) => {
  const date = addDays(MONDAY, day);
  return day === 6
    ? { date, open: [], closed_reason: 'outside_opening_hours' }
    : {
        date,
        open: [
          { start: `${date}T08:00:00Z`, end: `${date}T12:00:00Z` },
          { start: `${date}T13:00:00Z`, end: `${date}T17:00:00Z` },
        ],
        closed_reason: null,
      };
});

/**
 * Calendar view demo of the style guide (T-27): a week with one appointment per status
 * colour, closed hours greyed, drag/resize with « Annuler l’action », and a switch for each
 * §9.4 state.
 */
@Component({
  selector: 'mc-calendar-view-demo',
  imports: [CalendarView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3' },
  template: `
    <div
      role="group"
      [attr.aria-label]="text.calendarStates"
      class="inline-flex flex-wrap self-start rounded-control border border-border bg-surface p-[3px]"
    >
      @for (option of states; track option) {
        <button
          type="button"
          [attr.aria-pressed]="state() === option"
          [attr.data-calendar-state]="option"
          class="h-8 rounded-[7px] px-3 text-13 font-medium"
          [class]="state() === option ? 'bg-primary text-on-primary' : 'text-text hover:bg-bg'"
          (click)="state.set(option)"
        >
          {{ text.calendarStateLabels[option] }}
        </button>
      }
    </div>
    <mc-calendar-view
      data-testid="calendar-view-demo"
      [items]="shown()"
      [closed]="closed"
      [hours]="hours"
      [date]="monday"
      [loading]="state() === 'loading'"
      [error]="state() === 'error'"
      [emptyActionLabel]="fr.pages.agenda.emptyAction"
      (itemMove)="onMove($event)"
      (retry)="state.set('data')"
      (create)="state.set('data')"
    />
  `,
})
export class CalendarViewDemo {
  protected readonly fr = fr;
  protected readonly text = fr.pages.designSystem;
  protected readonly states: readonly DemoCalendarState[] = ['data', 'loading', 'empty', 'error'];
  protected readonly state = signal<DemoCalendarState>('data');
  protected readonly monday = MONDAY;
  protected readonly closed = closedRanges(DEMO_DAYS);
  protected readonly hours = visibleHours(DEMO_DAYS);

  private readonly notifications = inject(NotificationService);
  private readonly items = signal<CalendarItem[]>(demoItems());
  protected readonly shown = computed(() => (this.state() === 'data' ? this.items() : []));

  protected onMove(move: CalendarMove): void {
    const previous = this.items();
    this.items.update((rows) =>
      rows.map((row) =>
        row.id === move.id
          ? {
              ...row,
              start: move.start,
              end: new Date(new Date(move.start).getTime() + move.minutes * 60_000).toISOString(),
            }
          : row,
      ),
    );
    const title = previous.find((row) => row.id === move.id)?.title ?? '';
    this.notifications.undoable(
      this.text.calendarDemoMoved(title, wallTime(toClinicWall(move.start))),
      () => {
        this.items.set(previous);
        this.notifications.success(this.text.undoToastDone);
      },
    );
  }
}
