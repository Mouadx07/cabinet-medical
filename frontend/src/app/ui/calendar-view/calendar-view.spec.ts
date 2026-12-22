import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { settle } from '../../core/auth/testing/auth-fakes';
import { fr } from '../../i18n/fr';
import { query, required } from '../../testing/dom';
import {
  CalendarItem,
  CalendarLegendEntry,
  CalendarMode,
  CalendarMove,
  CalendarRange,
  CalendarView,
  calendarEvents,
  modeOf,
} from './calendar-view';
import { ClosedRange, periodRange } from './calendar-view.model';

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
      [hours]="hours()"
      [mode]="mode()"
      [date]="'2025-07-14'"
      [loading]="loading()"
      [error]="error()"
      [emptyActionLabel]="'Planifier un rendez-vous'"
      [legend]="legend"
      (rangeChange)="ranges.push($event)"
      (itemOpen)="opened.push($event)"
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
  readonly hours = signal({ min: '09:00:00', max: '18:00:00' });
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly ranges: CalendarRange[] = [];
  readonly moves: CalendarMove[] = [];
  readonly opened: string[] = [];
  readonly legend: CalendarLegendEntry[] = [
    { tone: 'info', label: 'Confirmé' },
    { tone: 'success', label: 'Terminé' },
  ];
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

  it('test_ef25_more_link_label_agrees_in_number', () => {
    // T-50 A-05: « +1 autres » in dense agenda columns.
    expect(fr.calendarView.more(1)).toBe('+1 autre');
    expect(fr.calendarView.more(7)).toBe('+7 autres');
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
    // Only the weeks of July 2025 (5 rows), well under the 42-day cap (D-48).
    expect(month.start).toBe('2025-06-30');
    expect(month.end).toBe('2025-08-03');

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

  it('test_ef25_day_and_week_grids_show_only_the_given_hours', async () => {
    const { fixture, host, root } = await render();
    const lanes = () =>
      Array.from(root.querySelectorAll('td.fc-timegrid-slot-lane')).map((lane) =>
        lane.getAttribute('data-time'),
      );
    // 09:00 → 18:00 in 30-min rows: nothing before the opening, nothing after the closing.
    expect(lanes()[0]).toBe('09:00:00');
    expect(lanes().at(-1)).toBe('17:30:00');
    expect(lanes()).toHaveLength(18);

    host.hours.set({ min: '08:00:00', max: '13:00:00' });
    fixture.detectChanges();
    await settle();
    expect(lanes()[0]).toBe('08:00:00');
    expect(lanes().at(-1)).toBe('12:30:00');
  });

  it('test_ef25_day_numbers_only_in_month_cells_never_in_week_columns', async () => {
    const { fixture, host, root } = await render();
    expect(root.querySelector('.fc-timegrid-col')).not.toBeNull();
    expect(root.querySelector('.fc-timegrid-col .mc-day__number')).toBeNull();
    expect(root.querySelector('.fc-timegrid-col-misc')).toBeNull();

    host.mode.set('month');
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    expect(root.querySelectorAll('.fc-daygrid-day .mc-day__number').length).toBeGreaterThan(27);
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

  it('test_enf14_period_range_is_the_range_the_calendar_reports', async () => {
    // The agenda asks for `periodRange` before the calendar is drawn (T-58): it must be the
    // range the calendar then reports, in every mode, as it moves from period to period.
    const { fixture, host, root } = await render();
    const step = async (testid: string) => {
      query<HTMLButtonElement>(root, `[data-testid="${testid}"]`).click();
      await settle();
      fixture.detectChanges();
    };
    for (const mode of ['week', 'month', 'day'] as const) {
      await step(`calendar-mode-${mode}`);
      for (let move = 0; move < 8; move += 1) {
        const range = required(host.ranges.at(-1), 'plage');
        expect(range.mode).toBe(mode);
        expect({ start: range.start, end: range.end }).toEqual(periodRange(mode, range.date));
        await step('calendar-next');
      }
    }
    // 27 real calendar redraws: over the default 5 s on a busy CPU.
  }, 30_000);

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

  it('test_ef25_day_panel_lists_the_selected_day_in_time_order_and_opens_an_item', async () => {
    const { fixture, host, root } = await render();
    host.items.set([
      { ...ITEM, id: 'late', start: '2025-07-14T10:00:00Z', end: '2025-07-14T10:20:00Z' },
      { ...ITEM, badge: { label: 'Confirmé', tone: 'info' } },
      { ...ITEM, id: 'other-day', start: '2025-07-15T08:00:00Z', end: '2025-07-15T08:20:00Z' },
    ]);
    fixture.detectChanges();
    expect(query(root, '[data-testid="calendar-day-title"]').textContent).toContain(
      'lundi 14 juillet',
    );
    expect(query(root, '[data-testid="calendar-day-count"]').textContent).toContain('2 éléments');
    const cards = Array.from(
      root.querySelectorAll<HTMLButtonElement>('[data-testid="calendar-day-item"]'),
    );
    expect(
      cards.map((card) => query(card, '[data-testid="calendar-day-time"]').textContent?.trim()),
    ).toEqual(['09:00', '11:00']);
    // WCAG 2.5.3: the visible text is the name; the full sentence is the description.
    expect(cards[0].hasAttribute('aria-label')).toBe(false);
    const description = cards[0].getAttribute('aria-describedby') ?? '';
    expect(root.querySelector(`[id="${description}"]`)?.textContent?.trim()).toBe(ITEM.label);
    expect(cards[0].querySelector('[data-testid="status-badge"]')?.textContent).toBe('Confirmé');
    cards[1].click();
    expect(host.opened).toEqual(['late']);
  });

  it('test_ef25_month_day_click_selects_the_day_and_moves_the_url_day_without_new_range', async () => {
    const { fixture, host, root } = await render();
    host.mode.set('month');
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    const before = required(host.ranges.at(-1), 'plage du mois');
    query<HTMLAnchorElement>(root, 'td.fc-daygrid-day[data-date="2025-07-15"] a').click();
    await settle();
    fixture.detectChanges();
    expect(host.ranges.at(-1)).toEqual({ ...before, date: '2025-07-15' });
    expect(query(root, 'td.fc-daygrid-day[data-date="2025-07-15"]').classList).toContain(
      'mc-selected',
    );
    expect(query(root, '[data-testid="calendar-day-title"]').textContent).toContain(
      'mardi 15 juillet',
    );
    expect(query(root, '[data-testid="calendar-day-empty"]')).not.toBeNull();

    query<HTMLButtonElement>(root, '[data-testid="calendar-open-day"]').click();
    await settle();
    fixture.detectChanges();
    expect(host.ranges.at(-1)).toMatchObject({ mode: 'day', start: '2025-07-15' });
  });

  it('test_ef25_legend_names_every_colour_and_month_chips_show_the_time', async () => {
    const { fixture, host, root } = await render();
    const legend = query(root, '[data-testid="calendar-footer"]');
    expect(legend.textContent).toContain('Confirmé');
    expect(legend.textContent).toContain('Terminé');
    host.mode.set('month');
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    const chip = query(root, '[data-testid="calendar-item"]');
    expect(query(chip, '.mc-event__time').textContent).toBe('09:00');
    expect(chip.getAttribute('title')).toBe(ITEM.label);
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
