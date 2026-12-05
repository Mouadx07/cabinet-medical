import { TestBed } from '@angular/core/testing';

import { settle } from '../../core/auth/testing/auth-fakes';
import { ThemeService } from '../../core/theme/theme.service';
import { query } from '../../testing/dom';
import { inMemoryPreferences } from '../../testing/preferences';
import { CHART_FACTORY, ChartHandle } from './chart-engine';
import { LineChart } from './line-chart';
import { ChartColors, ChartSeries, chartRows, lineChartOption } from './line-chart.model';

const COLORS: ChartColors = {
  primary: 'p',
  info: 'i',
  accent: 'a',
  text: 't',
  muted: 'm',
  border: 'b',
  surface: 's',
};
const SERIES: readonly ChartSeries[] = [
  {
    name: 'Systolique',
    tone: 'primary',
    points: [
      { date: '2026-10-01T09:00:00Z', value: 132 },
      { date: '2026-11-24T09:00:00Z', value: 145 },
    ],
  },
  {
    name: 'Diastolique',
    tone: 'info',
    points: [{ date: '2026-11-24T09:00:00Z', value: 92 }],
  },
];

interface FakeChart extends ChartHandle {
  options: object[];
  disposed: boolean;
}

describe('LineChart (EF-23)', () => {
  let charts: FakeChart[];

  // setTheme('dark') sets data-theme on <html>, shared by every spec file of the worker.
  afterEach(() => document.documentElement.removeAttribute('data-theme'));

  async function render(series: readonly ChartSeries[] = SERIES) {
    charts = [];
    TestBed.configureTestingModule({
      providers: [
        inMemoryPreferences(),
        {
          provide: CHART_FACTORY,
          useValue: (): Promise<ChartHandle> => {
            const chart: FakeChart = {
              options: [],
              disposed: false,
              setOption(option: object) {
                this.options.push(option);
              },
              resize: vi.fn(),
              dispose() {
                this.disposed = true;
              },
            };
            charts.push(chart);
            return Promise.resolve(chart);
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(LineChart);
    fixture.componentRef.setInput('heading', 'Tension artérielle');
    fixture.componentRef.setInput('unit', 'mmHg');
    fixture.componentRef.setInput('series', series);
    fixture.componentRef.setInput('thresholds', [{ value: 140, label: '140 mmHg' }]);
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    return fixture;
  }

  it('test_ef23_option_draws_each_series_with_a_dashed_threshold', () => {
    const option = lineChartOption(SERIES, [{ value: 140, label: '140 mmHg' }], 'mmHg', COLORS) as {
      series: { name: string; data: unknown[]; lineStyle: { color: string }; markLine?: unknown }[];
      xAxis: { type: string };
    };
    expect(option.xAxis.type).toBe('time');
    expect(option.series.map((s) => s.name)).toEqual(['Systolique', 'Diastolique']);
    expect(option.series[0].data).toEqual([
      ['2026-10-01T09:00:00Z', 132],
      ['2026-11-24T09:00:00Z', 145],
    ]);
    expect(option.series[0].lineStyle.color).toBe('p');
    expect(option.series[1].lineStyle.color).toBe('i');
    expect(option.series[0].markLine).toMatchObject({
      lineStyle: { type: 'dashed', color: 'a' },
      data: [{ yAxis: 140, name: '140 mmHg' }],
    });
    expect(option.series[1].markLine).toBeUndefined();
  });

  it('test_ef23_axis_and_tooltip_in_french_format', () => {
    const option = lineChartOption(SERIES, [], 'mmHg', COLORS) as {
      xAxis: { axisLabel: { formatter: (time: number) => string } };
      tooltip: { formatter: (params: unknown) => string };
    };
    expect(option.xAxis.axisLabel.formatter(Date.parse('2026-11-24T09:00:00Z'))).toBe('24/11');
    expect(
      option.tooltip.formatter([
        { marker: '', seriesName: 'Systolique', value: ['2026-11-24T09:00:00Z', 145] },
      ]),
    ).toBe('24/11/2026<br/>Systolique : 145 mmHg');
  });

  it('test_ef23_values_are_also_a_table_for_screen_readers', () => {
    expect(chartRows(SERIES)).toEqual([
      { date: '01/10/2026', values: ['132', '—'] },
      { date: '24/11/2026', values: ['145', '92'] },
    ]);
  });

  it('test_ef23_chart_drawn_then_redrawn_on_theme_change_and_disposed', async () => {
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;
    expect(charts).toHaveLength(1);
    expect(charts[0].options).toHaveLength(1);
    expect(query(root, '[data-testid="chart-data"]').textContent).toContain('145');
    expect(root.textContent).toContain('Seuil 140 mmHg');

    TestBed.inject(ThemeService).setTheme('dark');
    // The redraw is an effect: flush it, then wait for it explicitly (1 s at most) rather
    // than hoping one macrotask is enough on a loaded CPU.
    TestBed.tick();
    fixture.detectChanges();
    await vi.waitFor(() => expect(charts[0].options).toHaveLength(2), { timeout: 1_000 });

    fixture.destroy();
    expect(charts[0].disposed).toBe(true);
  });

  it('test_s9_4_chart_load_failure_offers_retry', async () => {
    let calls = 0;
    const chart: ChartHandle = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CHART_FACTORY,
          useValue: (): Promise<ChartHandle> =>
            ++calls === 1 ? Promise.reject(new Error('chunk')) : Promise.resolve(chart),
        },
      ],
    });
    const fixture = TestBed.createComponent(LineChart);
    fixture.componentRef.setInput('heading', 'Poids');
    fixture.componentRef.setInput('unit', 'kg');
    fixture.componentRef.setInput('series', SERIES);
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(query(root, '[data-testid="chart-error"]').textContent).toContain(
      'Le graphique n’a pas pu être affiché.',
    );

    query<HTMLButtonElement>(root, '[data-testid="chart-retry"]').click();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    expect(calls).toBe(2);
    expect(root.querySelector('[data-testid="chart-error"]')).toBeNull();
    expect(chart.setOption).toHaveBeenCalled();
  });

  it('test_ef23_no_measure_shows_the_empty_text_and_no_chart', async () => {
    const fixture = await render([{ name: 'Poids', tone: 'primary', points: [] }]);
    const root = fixture.nativeElement as HTMLElement;
    expect(query(root, '[data-testid="chart-empty"]').textContent).toContain(
      'Aucune mesure enregistrée.',
    );
    expect(charts).toHaveLength(0);
  });
});
