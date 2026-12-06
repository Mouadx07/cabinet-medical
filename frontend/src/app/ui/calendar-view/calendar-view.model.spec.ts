import {
  MAX_RANGE_DAYS,
  addDays,
  clinicToday,
  closedRanges,
  fromClinicWall,
  minutesBetween,
  periodRange,
  toClinicWall,
  viewRange,
  visibleHours,
  wallAt,
  wallDate,
  wallDay,
  wallTime,
} from './calendar-view.model';

const utc = (iso: string) => new Date(iso);

describe('calendar-view.model (EF-25, RG-29, D-48)', () => {
  // Dates whose Casablanca offset is settled in every tz database since 2018: summer at
  // UTC+1, Ramadan 2025 (1–30 March) at UTC+0.
  it('test_rg29_wall_clock_is_casablanca_time_at_utc_plus_one', () => {
    const wall = toClinicWall('2025-07-14T08:00:00Z');
    expect(wall.toISOString()).toBe('2025-07-14T09:00:00.000Z');
    expect(wallDate(wall)).toBe('2025-07-14');
    expect(wallTime(wall)).toBe('09:00');
    expect(fromClinicWall(wall)).toBe('2025-07-14T08:00:00.000Z');
  });

  it('test_rg29_wall_clock_follows_the_ramadan_offset', () => {
    const wall = toClinicWall('2025-03-15T08:00:00Z');
    expect(wallTime(wall)).toBe('08:00');
    expect(fromClinicWall(wallAt('2025-03-15', '10:20'))).toBe('2025-03-15T10:20:00.000Z');
    expect(fromClinicWall(wallAt('2025-07-15', '10:20'))).toBe('2025-07-15T09:20:00.000Z');
  });

  it('test_rg29_round_trip_is_exact_for_every_day_of_a_year', () => {
    for (let day = 0; day < 366; day++) {
      const instant = new Date(Date.UTC(2025, 0, 1, 9, 35) + day * 86_400_000);
      expect(fromClinicWall(toClinicWall(instant))).toBe(instant.toISOString());
    }
  });

  it('test_rg29_clinic_today_uses_the_clinic_day', () => {
    // 23:30 UTC on 14 July is already 15 July in Casablanca (UTC+1).
    expect(clinicToday(utc('2025-07-14T23:30:00Z'))).toBe('2025-07-15');
  });

  it('test_d48_view_range_is_inclusive_and_never_above_42_days', () => {
    const start = wallDay('2025-06-30');
    expect(viewRange(start, wallDay('2025-07-07'))).toEqual({
      start: '2025-06-30',
      end: '2025-07-06',
    });
    expect(viewRange(start, wallDay('2025-07-01'))).toEqual({
      start: '2025-06-30',
      end: '2025-06-30',
    });
    // Month view: a fixed 6-week grid = exactly 42 days.
    expect(viewRange(start, wallDay('2025-08-11'))).toEqual({
      start: '2025-06-30',
      end: '2025-08-10',
    });
    const capped = viewRange(start, wallDay('2025-09-30'));
    expect(capped.end).toBe(addDays('2025-06-30', MAX_RANGE_DAYS - 1));
  });

  it('test_enf14_period_range_is_the_day_the_week_from_monday_or_the_weeks_of_the_month', () => {
    expect(periodRange('day', '2025-07-16')).toEqual({ start: '2025-07-16', end: '2025-07-16' });
    expect(periodRange('week', '2025-07-16')).toEqual({ start: '2025-07-14', end: '2025-07-20' });
    expect(periodRange('week', '2025-07-20')).toEqual({ start: '2025-07-14', end: '2025-07-20' });
    expect(periodRange('week', '2025-07-14')).toEqual({ start: '2025-07-14', end: '2025-07-20' });
    expect(periodRange('month', '2025-07-14')).toEqual({ start: '2025-06-30', end: '2025-08-03' });
    // 1 Feb 2027 is a Monday and February ends on a Sunday: exactly 4 weeks.
    expect(periodRange('month', '2027-02-10')).toEqual({ start: '2027-02-01', end: '2027-02-28' });
    // Six rows, the longest month grid: still within 42 days (D-48).
    const longest = periodRange('month', '2026-08-15');
    expect(longest).toEqual({ start: '2026-07-27', end: '2026-09-06' });
    expect(addDays(longest.start, MAX_RANGE_DAYS - 1)).toBe(longest.end);
    // Across a year end.
    expect(periodRange('week', '2027-01-01')).toEqual({ start: '2026-12-28', end: '2027-01-03' });
  });

  it('test_ef25_closed_day_is_greyed_whole', () => {
    const ranges = closedRanges([
      { date: '2025-07-13', open: [], closed_reason: 'outside_opening_hours' },
    ]);
    expect(ranges).toEqual([
      { start: wallDay('2025-07-13'), end: wallDay('2025-07-14'), wholeDay: true },
    ]);
    expect(
      closedRanges([
        {
          date: '2025-07-14',
          open: [{ start: '2025-07-14T08:00:00Z', end: '2025-07-14T16:00:00Z' }],
          closed_reason: 'holiday',
        },
      ])[0].wholeDay,
    ).toBe(true);
  });

  it('test_ef25_closed_ranges_invert_the_open_intervals_including_the_break', () => {
    // Open 09:00–13:00 and 14:00–18:00 (Casablanca, UTC+1), given out of order.
    const ranges = closedRanges([
      {
        date: '2025-07-14',
        open: [
          { start: '2025-07-14T13:00:00Z', end: '2025-07-14T17:00:00Z' },
          { start: '2025-07-14T08:00:00Z', end: '2025-07-14T12:00:00Z' },
        ],
        closed_reason: null,
      },
    ]);
    expect(
      ranges.map((range) => [wallTime(range.start), wallTime(range.end), range.wholeDay]),
    ).toEqual([
      ['00:00', '09:00', false],
      ['13:00', '14:00', false],
      ['18:00', '00:00', false],
    ]);
    expect(wallDate(ranges[2].end)).toBe('2025-07-15');
  });

  it('test_ef25_visible_hours_are_the_opening_hours_of_the_period', () => {
    const day = (date: string, open: [string, string][], closed: string | null = null) => ({
      date,
      open: open.map(([start, end]) => ({ start: `${date}T${start}Z`, end: `${date}T${end}Z` })),
      closed_reason: closed,
    });
    // Nothing known yet (or every day closed): a plain working day.
    expect(visibleHours([])).toEqual({ min: '08:00:00', max: '18:00:00' });
    expect(visibleHours([day('2025-07-13', [], 'outside_opening_hours')])).toEqual({
      min: '08:00:00',
      max: '18:00:00',
    });
    // 09:00–12:30 and 14:00–18:00 in Casablanca (UTC+1): the grid starts at 09:00, not 07:00.
    const week = [
      day('2025-07-14', [
        ['08:00:00', '11:30:00'],
        ['13:00:00', '17:00:00'],
      ]),
      day('2025-07-19', [['08:00:00', '12:00:00']]),
    ];
    expect(visibleHours(week)).toEqual({ min: '09:00:00', max: '18:00:00' });
    // Whole hours around odd opening times.
    expect(visibleHours([day('2025-07-14', [['07:30:00', '16:15:00']])])).toEqual({
      min: '08:00:00',
      max: '18:00:00',
    });
  });

  it('test_ef25_visible_hours_widen_to_an_appointment_outside_the_opening_hours', () => {
    const open = [
      {
        date: '2025-07-14',
        open: [{ start: '2025-07-14T08:00:00Z', end: '2025-07-14T17:00:00Z' }],
        closed_reason: null,
      },
    ];
    // 08:50–09:10 in Casablanca: the grid starts at 08:00 so it stays visible.
    expect(
      visibleHours(open, [{ start: '2025-07-14T07:50:00Z', end: '2025-07-14T08:10:00Z' }]),
    ).toEqual({ min: '08:00:00', max: '18:00:00' });
    expect(
      visibleHours(open, [{ start: '2025-07-14T18:40:00Z', end: '2025-07-14T19:00:00Z' }]),
    ).toEqual({ min: '09:00:00', max: '20:00:00' });
    // No opening hours at all: the appointments alone set the grid.
    expect(
      visibleHours([], [{ start: '2025-07-14T09:00:00Z', end: '2025-07-14T09:20:00Z' }]),
    ).toEqual({ min: '10:00:00', max: '11:00:00' });
  });

  it('test_ef28_minutes_between_two_dates', () => {
    expect(minutesBetween(wallAt('2025-07-14', '09:00'), wallAt('2025-07-14', '09:35'))).toBe(35);
  });
});
