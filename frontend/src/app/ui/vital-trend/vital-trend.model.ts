/** One measure of a vital sign: ISO date-time of the consultation and the numeric value. */
export interface TrendPoint {
  readonly date: string;
  readonly value: number;
}

/** The vital-sign trend covers the last 6 months (D-42 « Vital-sign trend »). */
export const TREND_MONTHS = 6;

/** Size of the sparkline drawing (SVG user units; the SVG scales to its box). */
export const SPARK_WIDTH = 200;
export const SPARK_HEIGHT = 48;
const PAD = 4;

/** The measures of the last `months` months, oldest first. */
export function lastMonths(
  points: readonly TrendPoint[],
  months: number = TREND_MONTHS,
  now: Date = new Date(),
): TrendPoint[] {
  const since = new Date(now);
  since.setMonth(since.getMonth() - months);
  return points
    .filter((point) => {
      const time = new Date(point.date).getTime();
      return !Number.isNaN(time) && time >= since.getTime() && time <= now.getTime();
    })
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
}

export interface SparkGeometry {
  /** `x,y x,y …` of the polyline, oldest to latest. */
  readonly points: string;
  /** y of the threshold line, null without a threshold. */
  readonly thresholdY: number | null;
  /** Position of the latest measure (its dot). */
  readonly last: { readonly x: number; readonly y: number } | null;
}

/**
 * Drawing of the sparkline: x spreads the measures evenly (one per consultation), y scales
 * the values between the lowest and highest of the measures and the threshold, so the
 * threshold line always stays inside the box.
 */
export function sparkline(points: readonly TrendPoint[], threshold: number | null): SparkGeometry {
  if (points.length === 0) {
    return { points: '', thresholdY: null, last: null };
  }
  const values = points.map((point) => point.value);
  if (threshold !== null) values.push(threshold);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const y = (value: number): number =>
    round(SPARK_HEIGHT - PAD - ((value - min) / span) * (SPARK_HEIGHT - 2 * PAD));
  const step = points.length > 1 ? (SPARK_WIDTH - 2 * PAD) / (points.length - 1) : 0;
  const coords = points.map((point, index) => ({
    x: round(points.length > 1 ? PAD + index * step : SPARK_WIDTH / 2),
    y: y(point.value),
  }));
  return {
    points: coords.map((c) => `${c.x},${c.y}`).join(' '),
    thresholdY: threshold === null ? null : y(threshold),
    last: coords[coords.length - 1],
  };
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
