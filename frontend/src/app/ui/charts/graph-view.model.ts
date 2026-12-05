import { formatMoney, formatNumber } from '../format/format';
import { ChartColors, readChartColors } from './line-chart.model';

/** Chart types of the graph view (Odoo-like « Graphique » switch). */
export type GraphType = 'bar' | 'line' | 'pie';
export const GRAPH_TYPES: readonly GraphType[] = ['bar', 'line', 'pie'];

/** How a measure's values are written: a count, or an amount in MAD. */
export type GraphUnit = 'count' | 'amount';

/** One measure of the graph: a value per category (same order as the categories). */
export interface GraphMeasure {
  readonly key: string;
  readonly label: string;
  readonly unit: GraphUnit;
  readonly values: readonly number[];
}

/** Token colours of the graph: the chart colours plus the slice palette of the pie. */
export interface GraphColors extends ChartColors {
  readonly palette: readonly string[];
}

/** Slice colours of the pie, from the design tokens (light and dark, D-06). */
const PALETTE_TOKENS = [
  '--mc-color-primary',
  '--mc-color-info',
  '--mc-color-accent',
  '--mc-color-success',
  '--mc-color-warning',
  '--mc-color-danger',
  '--mc-tile-indigo-ink',
  '--mc-tile-teal-ink',
  '--mc-tile-amber-ink',
  '--mc-tile-coral-ink',
  '--mc-tile-green-ink',
  '--mc-tile-slate-ink',
];

export function readGraphColors(element: Element): GraphColors {
  const style = getComputedStyle(element);
  const palette = PALETTE_TOKENS.map(
    (token) => style.getPropertyValue(token).trim() || 'currentColor',
  );
  return { ...readChartColors(element), palette };
}

/** The colours of CSS custom properties (`--mc-color-info`…) in the element's theme. */
export function readTokens(element: Element, tokens: readonly string[]): string[] {
  const style = getComputedStyle(element);
  return tokens.map((token) => style.getPropertyValue(token).trim() || 'currentColor');
}

/** « 12 », « 1 250,00 MAD ». */
export function formatGraphValue(value: number, unit: GraphUnit): string {
  return unit === 'amount' ? formatMoney(value) : formatNumber(value);
}

/** Nothing to draw: no category, or every value is zero. */
export function graphIsEmpty(categories: readonly string[], measure: GraphMeasure | null): boolean {
  return !measure || categories.length === 0 || measure.values.every((value) => value === 0);
}

/** Rows of the accessible data table: one per category. */
export interface GraphRow {
  readonly label: string;
  readonly value: string;
}

export function graphRows(categories: readonly string[], measure: GraphMeasure): GraphRow[] {
  return categories.map((label, index) => ({
    label,
    value: formatGraphValue(measure.values[index] ?? 0, measure.unit),
  }));
}

interface AxisParam {
  readonly marker: string;
  readonly name: string;
  readonly value: number;
}

/** Sum of a measure's values (the total in the middle of the donut). */
export function graphTotal(measure: GraphMeasure): number {
  return measure.values.reduce((sum, value) => sum + value, 0);
}

interface PieParam {
  readonly marker: string;
  readonly name: string;
  readonly value: number;
  readonly percent: number;
}

/**
 * ECharts option of the graph view: one measure by category, as bars, a line or a donut
 * with the total in its middle. `sliceColors` (one per category) colours the bars and the
 * slices, for example the status colours of the agenda. Labels and values come from our own
 * data (no user HTML in the tooltips).
 */
export function graphOption(
  type: GraphType,
  categories: readonly string[],
  measure: GraphMeasure,
  colors: GraphColors,
  sliceColors: readonly string[] | null = null,
  showLegend = true,
): object {
  const colorOf = (index: number): string | undefined => sliceColors?.[index];
  const font = 'Inter, system-ui, sans-serif';
  const value = (n: number): string => formatGraphValue(n, measure.unit);
  const tooltip = {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    textStyle: { color: colors.text },
  };
  const base = { animation: false, textStyle: { fontFamily: font, color: colors.text } };
  if (type === 'pie') {
    return {
      ...base,
      color: colors.palette,
      legend: {
        show: showLegend,
        data: categories.filter((_, index) => (measure.values[index] ?? 0) > 0),
        type: 'scroll',
        bottom: 0,
        left: 0,
        textStyle: { color: colors.text },
        pageTextStyle: { color: colors.muted },
      },
      tooltip: {
        ...tooltip,
        trigger: 'item',
        formatter: (p: PieParam) =>
          `${p.marker}${p.name} : ${value(p.value)} (${formatNumber(p.percent)} %)`,
      },
      series: [
        {
          type: 'pie',
          name: measure.label,
          radius: ['52%', '76%'],
          center: ['50%', showLegend ? '44%' : '50%'],
          avoidLabelOverlap: true,
          itemStyle: { borderColor: colors.surface, borderWidth: 3, borderRadius: 4 },
          label: { show: false },
          labelLine: { show: false },
          emphasis: { scaleSize: 4 },
          // A zero slice has no area and a negative one (credit notes above the invoices of a
          // month) cannot be drawn: only positive slices; the total in the middle stays exact.
          data: categories
            .map((name, index) => ({
              name,
              value: measure.values[index] ?? 0,
              itemStyle: colorOf(index) ? { color: colorOf(index) } : undefined,
            }))
            .filter((slice) => slice.value > 0),
        },
        {
          // The total in the middle of the donut: an invisible, silent disc carrying the label.
          type: 'pie',
          name: 'total',
          silent: true,
          tooltip: { show: false },
          radius: [0, '48%'],
          center: ['50%', showLegend ? '44%' : '50%'],
          itemStyle: { color: 'transparent' },
          label: {
            position: 'center',
            formatter: `{total|${value(graphTotal(measure))}}\n{label|${measure.label}}`,
            rich: {
              total: { color: colors.text, fontSize: 24, fontWeight: 800, lineHeight: 32 },
              label: { color: colors.muted, fontSize: 12, lineHeight: 18 },
            },
          },
          labelLine: { show: false },
          data: [{ name: '', value: 1 }],
        },
      ],
    };
  }
  const axisLabel = { color: colors.muted, fontFamily: font };
  return {
    ...base,
    grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
    legend: { show: false },
    tooltip: {
      ...tooltip,
      trigger: 'axis',
      formatter: (params: AxisParam | AxisParam[]) => {
        const list = Array.isArray(params) ? params : [params];
        const header = list.length > 0 ? list[0].name : '';
        const lines = list.map((p) => `${p.marker}${measure.label} : ${value(p.value)}`);
        return [header, ...lines].join('<br/>');
      },
    },
    xAxis: {
      type: 'category',
      data: [...categories],
      axisLabel: { ...axisLabel, hideOverlap: true },
      axisLine: { lineStyle: { color: colors.border } },
      axisTick: { alignWithLabel: true },
    },
    yAxis: {
      type: 'value',
      minInterval: measure.unit === 'count' ? 1 : undefined,
      axisLabel: { ...axisLabel, formatter: (n: number) => formatNumber(n) },
      splitLine: { lineStyle: { color: colors.border } },
    },
    series: [
      {
        type,
        name: measure.label,
        data: measure.values.map((v, index) =>
          type === 'bar' && colorOf(index) ? { value: v, itemStyle: { color: colorOf(index) } } : v,
        ),
        barMaxWidth: 40,
        symbolSize: 6,
        lineStyle: { color: colors.primary, width: 2 },
        itemStyle: { color: colors.primary, borderRadius: type === 'bar' ? [6, 6, 0, 0] : 0 },
        areaStyle: type === 'line' ? { color: colors.primary, opacity: 0.08 } : undefined,
        smooth: type === 'line' ? 0.25 : false,
      },
    ],
  };
}
