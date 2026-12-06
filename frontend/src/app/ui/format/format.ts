/**
 * Display formats of the view kit (cahier §9.5, the coding conventions §5–6): dates JJ/MM/AAAA in
 * Africa/Casablanca, amounts « 1 250,00 MAD ». Amounts arrive from the API as decimal
 * strings; sums are computed on scaled integers so they never drift (0.1 + 0.2 = 0.30).
 */

export const TIME_ZONE = 'Africa/Casablanca';
/** Shown for a missing value: an empty cell reads as a rendering bug. */
export const EMPTY_VALUE = '—';
const NBSP = '\u00a0';
/** Intl fr-FR groups thousands with U+202F; one space kind everywhere keeps output stable. */
const GROUP_SEPARATOR = /\u202f/g;

const MONEY = new Intl.NumberFormat('fr-FR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const NUMBER = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const DATE = new Intl.DateTimeFormat('fr-FR', {
  timeZone: TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const DATE_TIME = new Intl.DateTimeFormat('fr-FR', {
  timeZone: TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const TIME = new Intl.DateTimeFormat('fr-FR', {
  timeZone: TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DECIMAL = /^(-)?(\d+)(?:\.(\d+))?$/;

export type NumericValue = string | number | null | undefined;

function isMissing(value: unknown): value is null | undefined | '' {
  return value === null || value === undefined || value === '';
}

function toNumber(value: NumericValue): number | null {
  if (isMissing(value)) {
    return null;
  }
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

/** « 1 250,00 MAD »; a non-breaking space keeps the currency on the amount's line. */
export function formatMoney(value: NumericValue): string {
  const number = toNumber(value);
  if (number === null) {
    return EMPTY_VALUE;
  }
  return `${MONEY.format(number).replace(GROUP_SEPARATOR, NBSP)}${NBSP}MAD`;
}

/** « 70 % », « 72,5 % » (a rate sent as "72.50"); a non-breaking space before « % ». */
export function formatPercent(value: NumericValue): string {
  const number = toNumber(value);
  if (number === null) {
    return EMPTY_VALUE;
  }
  return `${NUMBER.format(number).replace(GROUP_SEPARATOR, NBSP)}${NBSP}%`;
}

const LOCAL_PHONE = /^0[5-7]\d{8}$/;
const INTERNATIONAL_PHONE = /^\+212([5-7])(\d{8})$/;

/**
 * Moroccan phone in pairs: « 06 12 34 56 78 », « +212 6 12 34 56 78 » (RG-06 numbers as
 * stored by the API). Any other value is shown as is.
 */
export function formatPhone(value: string | null | undefined): string {
  if (isMissing(value)) {
    return EMPTY_VALUE;
  }
  if (LOCAL_PHONE.test(value)) {
    return (value.match(/\d{2}/g) ?? []).join(NBSP);
  }
  const international = INTERNATIONAL_PHONE.exec(value);
  if (international) {
    const [, first, rest] = international;
    return ['+212', first, ...(rest.match(/\d{2}/g) ?? [])].join(NBSP);
  }
  return value;
}

/** « 1 250 », « 3,5 ». */
export function formatNumber(value: NumericValue): string {
  const number = toNumber(value);
  return number === null ? EMPTY_VALUE : NUMBER.format(number).replace(GROUP_SEPARATOR, NBSP);
}

/**
 * JJ/MM/AAAA. A date-only value (« 2026-12-12 », a birth date) is shown as is: converting it
 * through a time zone could move it to the previous day.
 */
export function formatDate(value: string | Date | null | undefined): string {
  if (isMissing(value)) {
    return EMPTY_VALUE;
  }
  if (typeof value === 'string') {
    const match = DATE_ONLY.exec(value);
    if (match) {
      return `${match[3]}/${match[2]}/${match[1]}`;
    }
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? EMPTY_VALUE : DATE.format(date);
}

/** JJ/MM/AAAA HH:mm, Africa/Casablanca (the API stores UTC). */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (isMissing(value)) {
    return EMPTY_VALUE;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? EMPTY_VALUE : DATE_TIME.format(date).replace(',', '');
}

/** HH:MM, Africa/Casablanca (« Enregistré à 10:42 », « modifié par X à HH:MM », RG-26). */
export function formatTime(value: string | Date | null | undefined): string {
  if (isMissing(value)) {
    return EMPTY_VALUE;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? EMPTY_VALUE : TIME.format(date);
}

/**
 * Exact sum of decimal values (API money strings or numbers), returned as a decimal string
 * with the largest scale met (« 450.00 »). Missing or malformed values count as zero.
 */
export function sumDecimals(values: readonly NumericValue[]): string {
  const parsed = values.flatMap((value) => {
    if (isMissing(value)) {
      return [];
    }
    const text = typeof value === 'number' ? String(value) : value.trim();
    const match = DECIMAL.exec(text);
    return match ? [{ sign: match[1] ? -1n : 1n, whole: match[2], fraction: match[3] ?? '' }] : [];
  });
  const scale = Math.max(0, ...parsed.map((part) => part.fraction.length));
  let total = 0n;
  for (const part of parsed) {
    total += part.sign * BigInt(part.whole + part.fraction.padEnd(scale, '0'));
  }
  const negative = total < 0n;
  const digits = (negative ? -total : total).toString().padStart(scale + 1, '0');
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale);
  return `${negative ? '-' : ''}${whole}${scale > 0 ? `.${fraction}` : ''}`;
}
