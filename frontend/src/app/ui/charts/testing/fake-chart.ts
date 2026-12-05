import { ChartHandle } from '../chart-engine';

/** A chart that records its options (no ECharts in unit tests). */
export interface FakeChart extends ChartHandle {
  readonly options: object[];
  disposed: boolean;
}

export function fakeChartFactory(charts: FakeChart[]): () => Promise<ChartHandle> {
  return () => {
    const chart: FakeChart = {
      options: [],
      disposed: false,
      setOption(option: object) {
        this.options.push(option);
      },
      resize: () => undefined,
      dispose() {
        this.disposed = true;
      },
    };
    charts.push(chart);
    return Promise.resolve(chart);
  };
}
