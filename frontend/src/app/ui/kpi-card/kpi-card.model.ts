import { EMPTY_VALUE, formatMoney, formatNumber } from '../format/format';

/** Unit of an indicator, as the API gives it (EF-52 → EF-55). */
export type KpiUnit = 'count' | 'percent' | 'amount' | 'minutes';

const NBSP = ' ';
const ONE_DECIMAL = new Intl.NumberFormat('fr-FR', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/**
 * An indicator's value for display: « 12 », « 1 250,00 MAD », « 12,5 % », « 8,0 min ».
 * The API sends exact decimal strings; null (no data yet) is « — ».
 */
export function formatKpiValue(value: string | null, unit: KpiUnit): string {
  if (value === null || value.trim() === '') {
    return EMPTY_VALUE;
  }
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return EMPTY_VALUE;
  }
  switch (unit) {
    case 'amount':
      return formatMoney(number);
    case 'percent':
      return `${ONE_DECIMAL.format(number)}${NBSP}%`;
    case 'minutes':
      return `${ONE_DECIMAL.format(number)}${NBSP}min`;
    default:
      return formatNumber(number);
  }
}

/** Tile colour of a card's icon (tokens `--mc-tile-<tone>-tint|ink`, D-42; no hex). */
export type KpiTone = 'teal' | 'coral' | 'indigo' | 'amber' | 'green' | 'slate';

/** SVG paths of a sparkline drawn in a `width` × `height` box (2 px kept for the stroke). */
export interface Sparkline {
  readonly line: string;
  readonly area: string;
}

/**
 * The line and the filled area under it for `values`, oldest first; null under two values.
 * A flat series is drawn in the middle of the box.
 */
export function sparkline(
  values: readonly number[],
  width: number,
  height: number,
): Sparkline | null {
  if (values.length < 2 || values.some((v) => !Number.isFinite(v))) {
    return null;
  }
  const pad = 2;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min;
  const step = (width - pad * 2) / (values.length - 1);
  const y = (v: number): number =>
    range === 0 ? height / 2 : pad + (height - pad * 2) * (1 - (v - min) / range);
  const points = values.map((v, i) => `${round(pad + i * step)},${round(y(v))}`);
  const line = `M${points.join(' L')}`;
  const area = `${line} L${round(width - pad)},${height} L${pad},${height} Z`;
  return { line, area };
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}
