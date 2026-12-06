import { TIME_ZONE } from '../format/format';

/**
 * Pure helpers of the calendar view (cahier §9.1, EF-25).
 *
 * FullCalendar runs in UTC mode and receives "wall-clock" times: the clock of the clinic
 * (Africa/Casablanca, RG-29) written as if it were UTC. The screen then shows the clinic's
 * time whatever the zone of the browser, without a time-zone plugin, and a dropped event is
 * turned back into a real instant with `fromClinicWall` (Morocco is UTC+1, UTC+0 during
 * Ramadan: the offset is read from Intl for each date).
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** D-48: the calendar endpoint and the availability endpoint accept at most 42 days. */
export const MAX_RANGE_DAYS = 42;

const PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function pad(value: number, size = 2): string {
  return String(value).padStart(size, '0');
}

/** Clinic wall clock of an instant, as UTC milliseconds. */
function wallMs(instant: Date): number {
  const parts: Record<string, number> = {};
  for (const part of PARTS.formatToParts(instant)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return Date.UTC(
    parts['year'],
    parts['month'] - 1,
    parts['day'],
    parts['hour'] % 24,
    parts['minute'],
    parts['second'],
  );
}

/** Clinic wall clock of an instant, as a FullCalendar date (UTC fields = Casablanca clock). */
export function toClinicWall(value: string | Date): Date {
  const instant = typeof value === 'string' ? new Date(value) : value;
  return new Date(wallMs(instant) + instant.getUTCMilliseconds());
}

/** The real instant (ISO 8601, UTC) of a wall-clock date read back from FullCalendar. */
export function fromClinicWall(wall: Date): string {
  const target = wall.getTime();
  let guess = target - (wallMs(new Date(target)) - target);
  // One correction is enough except right at an offset change; two make it exact.
  for (let i = 0; i < 2; i++) {
    guess += target - wallMs(new Date(guess));
  }
  return new Date(guess).toISOString();
}

/** `YYYY-MM-DD` of a wall-clock date. */
export function wallDate(wall: Date): string {
  return `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}`;
}

/** `HH:MM` of a wall-clock date. */
export function wallTime(wall: Date): string {
  return `${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}`;
}

/** Wall-clock midnight of a `YYYY-MM-DD` day. */
export function wallDay(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date));
}

/** Wall-clock date of a day (`YYYY-MM-DD`) and a time (`HH:MM`). */
export function wallAt(day: string, time: string): Date {
  const [hours, minutes] = time.split(':').map(Number);
  return new Date(wallDay(day).getTime() + (hours * 60 + minutes) * MINUTE_MS);
}

/** Today in the clinic (`YYYY-MM-DD`). */
export function clinicToday(now: Date = new Date()): string {
  return wallDate(toClinicWall(now));
}

export function addDays(day: string, days: number): string {
  return wallDate(new Date(wallDay(day).getTime() + days * DAY_MS));
}

/** Minutes between two dates. */
export function minutesBetween(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / MINUTE_MS);
}

/**
 * Inclusive day range asked to the API for a FullCalendar view (`activeEnd` is exclusive).
 * Never more than 42 days (D-48): the month view shows only the weeks of the month.
 */
export function viewRange(activeStart: Date, activeEnd: Date): { start: string; end: string } {
  const start = wallDate(activeStart);
  const days = Math.min(
    MAX_RANGE_DAYS,
    Math.round((activeEnd.getTime() - activeStart.getTime()) / DAY_MS),
  );
  return { start, end: addDays(start, Math.max(days, 1) - 1) };
}

/** Monday of the week of `day`: the calendar's weeks start on Monday (`firstDay: 1`). */
function mondayOf(day: string): string {
  return addDays(day, -((wallDay(day).getUTCDay() + 6) % 7));
}

/**
 * The days a view of `mode` around `day` shows, as the calendar lays them out (weeks from
 * Monday; the month grid has only the weeks of the month, `fixedWeekCount: false`): the
 * same range as its `rangeChange`. The agenda asks for it before the calendar is first
 * drawn (T-58, ENF-14).
 */
export function periodRange(
  mode: 'day' | 'week' | 'month',
  day: string,
): { start: string; end: string } {
  if (mode === 'day') return { start: day, end: day };
  if (mode === 'week') {
    const start = mondayOf(day);
    return { start, end: addDays(start, 6) };
  }
  const first = `${day.slice(0, 8)}01`;
  const next = wallDay(first);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const last = addDays(wallDate(next), -1);
  return { start: mondayOf(first), end: addDays(mondayOf(last), 6) };
}

export interface Interval {
  readonly start: string;
  readonly end: string;
}

/** One day of opening hours, as read from the availability API (EF-25). */
export interface OpeningDay {
  readonly date: string;
  readonly open: readonly Interval[];
  readonly closed_reason: string | null;
}

/** A greyed range of the calendar (wall clock). */
export interface ClosedRange {
  readonly start: Date;
  readonly end: Date;
  /** The whole day is closed (holiday, closure, leave, non-working day). */
  readonly wholeDay: boolean;
}

/**
 * Times outside the opening hours, to grey in the calendar (EF-25): the whole day when it
 * is closed, otherwise the gaps around and between its open intervals (break included).
 */
export function closedRanges(days: readonly OpeningDay[]): ClosedRange[] {
  const ranges: ClosedRange[] = [];
  for (const day of days) {
    const dayStart = wallDay(day.date);
    const dayEnd = new Date(dayStart.getTime() + DAY_MS);
    const open = day.open
      .map((interval) => ({ start: toClinicWall(interval.start), end: toClinicWall(interval.end) }))
      .sort((a, b) => a.start.getTime() - b.start.getTime());
    if (day.closed_reason || open.length === 0) {
      ranges.push({ start: dayStart, end: dayEnd, wholeDay: true });
      continue;
    }
    let cursor = dayStart;
    for (const interval of open) {
      if (interval.start > cursor)
        ranges.push({ start: cursor, end: interval.start, wholeDay: false });
      if (interval.end > cursor) cursor = interval.end;
    }
    if (cursor < dayEnd) ranges.push({ start: cursor, end: dayEnd, wholeDay: false });
  }
  return ranges;
}

/** Hours shown when the period has no opening hours and no appointment (all closed). */
export const DEFAULT_HOURS = { min: '08:00:00', max: '18:00:00' } as const;

/**
 * Hours shown by the day and week views: from the earliest opening to the latest closing of
 * the period (whole hours), so the grid starts and ends with the clinic's day. Widened to the
 * appointments of the period, so one booked outside the hours is never hidden. A period with
 * neither shows `DEFAULT_HOURS`.
 */
export function visibleHours(
  days: readonly OpeningDay[],
  items: readonly Interval[] = [],
): { min: string; max: string } {
  let min = Infinity;
  let max = -Infinity;
  const widen = (start: Date, end: Date): void => {
    const midnight = wallDay(wallDate(start)).getTime();
    min = Math.min(min, (start.getTime() - midnight) / MINUTE_MS);
    max = Math.max(max, (end.getTime() - midnight) / MINUTE_MS);
  };
  for (const day of days) {
    if (day.closed_reason) continue;
    for (const interval of day.open)
      widen(toClinicWall(interval.start), toClinicWall(interval.end));
  }
  for (const item of items) widen(toClinicWall(item.start), toClinicWall(item.end));
  if (min === Infinity) return { ...DEFAULT_HOURS };
  const time = (minutes: number): string =>
    `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00`;
  const first = Math.max(0, Math.floor(min / 60) * 60);
  const last = Math.min(24 * 60, Math.ceil(max / 60) * 60);
  return { min: time(first), max: time(Math.max(last, first + 60)) };
}
