import { formatDate, formatNumber } from '../format/format';

/** Colour role of a series; resolved from the design tokens at draw time (light and dark). */
export type ChartTone = 'primary' | 'info' | 'accent';

export interface ChartPoint {
  /** ISO date-time. */
  readonly date: string;
  readonly value: number;
}

export interface ChartSeries {
  readonly name: string;
  readonly tone: ChartTone;
  readonly points: readonly ChartPoint[];
}

/** Alert threshold drawn as a dashed horizontal line. */
export interface ChartThreshold {
  readonly value: number;
  readonly label: string;
}

/** Token colours the chart needs, read from the CSS variables of the current theme. */
export interface ChartColors {
  readonly primary: string;
  readonly info: string;
  readonly accent: string;
  readonly text: string;
  readonly muted: string;
  readonly border: string;
  readonly surface: string;
}

const TOKEN_OF: Readonly<Record<keyof ChartColors, string>> = {
  primary: '--mc-color-primary',
  info: '--mc-color-info',
  accent: '--mc-color-accent',
  text: '--mc-color-text',
  muted: '--mc-color-text-muted',
  border: '--mc-color-border',
  surface: '--mc-color-surface',
};

/** The token colours of the element's theme (no hard-coded colour, D-06). */
export function readChartColors(element: Element): ChartColors {
  const style = getComputedStyle(element);
  const entries = Object.entries(TOKEN_OF).map(([key, token]) => [
    key,
    style.getPropertyValue(token).trim() || 'currentColor',
  ]);
  return Object.fromEntries(entries) as unknown as ChartColors;
}

/** Rows of the accessible data table: one per date, one value per series. */
export interface ChartRow {
  readonly date: string;
  readonly values: readonly string[];
}

export function chartRows(series: readonly ChartSeries[]): ChartRow[] {
  const dates = [...new Set(series.flatMap((s) => s.points.map((p) => p.date)))].sort(
    (a, b) => new Date(a).getTime() - new Date(b).getTime(),
  );
  return dates.map((date) => ({
    date: formatDate(date),
    values: series.map((s) => {
      const point = s.points.find((p) => p.date === date);
      return point ? formatNumber(point.value) : '—';
    }),
  }));
}

interface TooltipParam {
  readonly marker: string;
  readonly seriesName: string;
  readonly value: readonly [string, number];
}

/** « 24/11 » on the time axis (the tooltip and the data table give the full date). */
export function shortDate(time: number): string {
  return formatDate(new Date(time)).slice(0, 5);
}

/** ECharts option of a time line chart (EF-23): one line per series, dashed thresholds. */
export function lineChartOption(
  series: readonly ChartSeries[],
  thresholds: readonly ChartThreshold[],
  unit: string,
  colors: ChartColors,
): object {
  const axisLabel = { color: colors.muted, fontFamily: 'Inter, system-ui, sans-serif' };
  const values = (value: number): string => `${formatNumber(value)} ${unit}`;
  return {
    animation: false,
    textStyle: { fontFamily: 'Inter, system-ui, sans-serif', color: colors.text },
    grid: { left: 8, right: 16, top: series.length > 1 ? 32 : 16, bottom: 8, containLabel: true },
    legend:
      series.length > 1
        ? { top: 0, left: 0, textStyle: { color: colors.text }, itemWidth: 14 }
        : { show: false },
    tooltip: {
      trigger: 'axis',
      backgroundColor: colors.surface,
      borderColor: colors.border,
      textStyle: { color: colors.text },
      // French date and values; names and values come from our own data (no user HTML).
      formatter: (params: TooltipParam | TooltipParam[]) => {
        const list = Array.isArray(params) ? params : [params];
        const header = list.length > 0 ? formatDate(list[0].value[0]) : '';
        const lines = list.map((p) => `${p.marker}${p.seriesName} : ${values(p.value[1])}`);
        return [header, ...lines].join('<br/>');
      },
    },
    xAxis: {
      type: 'time',
      splitNumber: 4,
      axisLabel: { ...axisLabel, hideOverlap: true, formatter: (time: number) => shortDate(time) },
      axisLine: { lineStyle: { color: colors.border } },
      splitLine: { show: false },
    },
    yAxis: {
      type: 'value',
      scale: true,
      axisLabel: { ...axisLabel, formatter: (value: number) => formatNumber(value) },
      splitLine: { lineStyle: { color: colors.border } },
    },
    series: series.map((s, index) => ({
      type: 'line',
      name: s.name,
      data: s.points.map((p) => [p.date, p.value]),
      symbolSize: 6,
      lineStyle: { color: colors[s.tone], width: 2 },
      itemStyle: { color: colors[s.tone] },
      markLine:
        index === 0 && thresholds.length > 0
          ? {
              silent: true,
              symbol: 'none',
              lineStyle: { type: 'dashed', color: colors.accent, width: 1 },
              label: {
                color: colors.muted,
                position: 'insideEndTop',
                formatter: (p: { name: string }) => p.name,
              },
              data: thresholds.map((t) => ({ yAxis: t.value, name: t.label })),
            }
          : undefined,
    })),
  };
}
