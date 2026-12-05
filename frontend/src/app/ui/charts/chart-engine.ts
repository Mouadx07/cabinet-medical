import { InjectionToken } from '@angular/core';

/** The part of an ECharts instance the kit uses. */
export interface ChartHandle {
  setOption(option: object, notMerge?: boolean): void;
  resize(): void;
  dispose(): void;
}

/** Creates a chart in `element`. Tests provide a fake; the app loads ECharts lazily. */
export type ChartFactory = (element: HTMLElement) => Promise<ChartHandle>;

/**
 * Apache ECharts (stack, the coding conventions §2), tree-shaken to line, bar and pie charts (SVG renderer)
 * and loaded on first use only, so it stays out of the initial bundle.
 */
export async function loadEcharts(element: HTMLElement): Promise<ChartHandle> {
  const [core, charts, components, renderers] = await Promise.all([
    import('echarts/core'),
    import('echarts/charts'),
    import('echarts/components'),
    import('echarts/renderers'),
  ]);
  core.use([
    charts.LineChart,
    charts.BarChart,
    charts.PieChart,
    components.GridComponent,
    components.TooltipComponent,
    components.LegendComponent,
    components.MarkLineComponent,
    renderers.SVGRenderer,
  ]);
  return core.init(element, null, { renderer: 'svg' });
}

export const CHART_FACTORY = new InjectionToken<ChartFactory>('CHART_FACTORY', {
  providedIn: 'root',
  factory: () => loadEcharts,
});
