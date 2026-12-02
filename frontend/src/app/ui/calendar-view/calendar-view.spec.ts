import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { settle } from '../../core/auth/testing/auth-fakes';
import { query, required } from '../../testing/dom';
import {
  CalendarItem,
  CalendarMode,
  CalendarMove,
  CalendarRange,
  CalendarView,
  calendarEvents,
  modeOf,
} from './calendar-view';
import { ClosedRange } from './calendar-view.model';

const ITEM: CalendarItem = {
  id: 'a-1',
  start: '2025-07-14T08:00:00Z',
  end: '2025-07-14T08:20:00Z',
  title: 'Youssef Amrani',
  detail: 'Consultation',
  label: 'Youssef Amrani, le 14/07/2025 de 09:00 à 09:20, Confirmé',
  tone: 'info',
  editable: true,
};
const CLOSED: ClosedRange[] = [
  {
    start: new Date(Date.UTC(2025, 6, 13)),
    end: new Date(Date.UTC(2025, 6, 14)),
    wholeDay: true,
  },
  {
    start: new Date(Date.UTC(2025, 6, 14, 12)),
    end: new Date(Date.UTC(2025, 6, 14, 14)),
    wholeDay: false,
  },
];

@Component({
  imports: [CalendarView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-calendar-view
      [items]="items()"
      [closed]="closed()"
      [mode]="mode()"
      [date]="'2025-07-14'"
      [loading]="loading()"
      [error]="error()"
      [emptyActionLabel]="'Planifier un rendez-vous'"
      (rangeChange)="ranges.push($event)"
      (itemMove)="moves.push($event)"
      (retry)="retries = retries + 1"
      (create)="creates = creates + 1"
    />
  `,
})
class Host {
  readonly items = signal<CalendarItem[]>([ITEM]);
  readonly closed = signal<ClosedRange[]>(CLOSED);
  readonly mode = signal<CalendarMode>('week');
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly ranges: CalendarRange[] = [];
  readonly moves: CalendarMove[] = [];
  retries = 0;
  creates = 0;
}

describe('CalendarView (EF-25, EF-28, §9.4)', () => {
  async function render() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, host: fixture.componentInstance, root: fixture.nativeElement as HTMLElement };
  }

  it('test_ef25_status_tone_becomes_the_event_class_and_only_editable_items_drag', () => {
    const events = calendarEvents(
      [ITEM, { ...ITEM, id: 'a-2', editable: false, tone: 'success' }],
      [],
      'week',
    );
    expect(events.map((e) => [e.id, e.startEditable, e.durationEditable])).toEqual([
      ['a-1', true, true],
      ['a-2', false, false],
    ]);
    expect(events[0].classNames).toEqual(['mc-event', 'mc-event--info']);
    expect(events[1].classNames).toEqual(['mc-event', 'mc-event--success']);
  });

  it('test_ef25_closed_times_are_grey_background_whole_days_only_in_month', () => {
    const week = calendarEvents([], CLOSED, 'week');
    expect(week).toHaveLength(2);
    expect(
      week.every((e) => e.display === 'background' && e.classNames?.includes('mc-closed')),
    ).toBe(true);
    const month = calendarEvents([], CLOSED, 'month');
    expect(month).toHaveLength(1);
    expect(month[0].allDay).toBe(true);
  });

  it('test_ef25_items_are_shown_in_the_clinic_wall_clock', () => {
    const [event] = calendarEvents([ITEM], [], 'day');
    // 08:00Z in July is 09:00 in Casablanca (UTC+1): the calendar runs on wall-clock UTC.
    expect((event.start as Date).toISOString()).toBe('2025-07-14T09:00:00.000Z');
  });

  it('test_ef25_view_types_map_to_day_week_month', () => {
    expect(modeOf('timeGridDay')).toBe('day');
    expect(modeOf('timeGridWeek')).toBe('week');
    expect(modeOf('dayGridMonth')).toBe('month');
  });

  it('test_ef25_renders_and_reports_week_then_month_range_within_42_days', async () => {
    const { fixture, host, root } = await render();
    expect(root.querySelector('.fc')).not.toBeNull();
    expect(host.ranges.at(-1)).toEqual({
      mode: 'week',
      date: '2025-07-14',
      start: '2025-07-14',
      end: '2025-07-20',
    });

    query<HTMLButtonElement>(root, '[data-testid="calendar-mode-month"]').click();
    await settle();
    fixture.detectChanges();
    const month = required(host.ranges.at(-1), 'plage du mois');
    expect(month.mode).toBe('month');
    expect(month.start).toBe('2025-06-30');
    expect(month.end).toBe('2025-08-10');

    query<HTMLButtonElement>(root, '[data-testid="calendar-mode-day"]').click();
    await settle();
    fixture.detectChanges();
    expect(host.ranges.at(-1)).toMatchObject({
      mode: 'day',
      start: '2025-07-14',
      end: '2025-07-14',
    });
    expect(query(root, '[data-testid="calendar-mode-day"]').getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('test_ef25_prev_next_move_by_one_period', async () => {
    const { fixture, host, root } = await render();
    query<HTMLButtonElement>(root, '[data-testid="calendar-next"]').click();
    await settle();
    fixture.detectChanges();
    expect(host.ranges.at(-1)).toMatchObject({ start: '2025-07-21', end: '2025-07-27' });
    query<HTMLButtonElement>(root, '[data-testid="calendar-prev"]').click();
    query<HTMLButtonElement>(root, '[data-testid="calendar-prev"]').click();
    await settle();
    fixture.detectChanges();
    expect(host.ranges.at(-1)).toMatchObject({ start: '2025-07-07', end: '2025-07-13' });
  });

  it('test_ef25_month_view_shows_the_item_with_its_status_class_and_label', async () => {
    const { fixture, host, root } = await render();
    host.mode.set('month');
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    const item = query(root, '[data-testid="calendar-item"]');
    expect(item.classList).toContain('mc-event--info');
    expect(item.getAttribute('aria-label')).toBe(ITEM.label);
    expect(item.textContent).toContain('Youssef Amrani');
    expect(root.querySelector('.mc-closed')).not.toBeNull();
  });

  it('test_ef25_empty_period_offers_its_action', async () => {
    const { fixture, host, root } = await render();
    host.items.set([]);
    fixture.detectChanges();
    query<HTMLButtonElement>(root, '[data-testid="calendar-empty-action"]').click();
    expect(host.creates).toBe(1);
  });

  it('test_s94_skeleton_only_after_300ms_and_error_offers_retry', async () => {
    vi.useFakeTimers();
    try {
      const fixture = TestBed.createComponent(Host);
      fixture.componentInstance.loading.set(true);
      fixture.detectChanges();
      vi.advanceTimersByTime(299);
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelector('[data-testid="calendar-skeleton"]')).toBeNull();
      vi.advanceTimersByTime(2);
      fixture.detectChanges();
      expect(root.querySelector('[data-testid="calendar-skeleton"]')).not.toBeNull();

      fixture.componentInstance.loading.set(false);
      fixture.componentInstance.error.set(true);
      fixture.detectChanges();
      expect(root.querySelector('[data-testid="calendar-skeleton"]')).toBeNull();
      query<HTMLButtonElement>(root, '[data-testid="retry"]').click();
      expect(fixture.componentInstance.retries).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
