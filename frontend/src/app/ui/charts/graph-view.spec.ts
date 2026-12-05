import { TestBed } from '@angular/core/testing';

import { settle } from '../../core/auth/testing/auth-fakes';
import { ThemeService } from '../../core/theme/theme.service';
import { fr } from '../../i18n/fr';
import { query } from '../../testing/dom';
import { inMemoryPreferences } from '../../testing/preferences';
import { CHART_FACTORY, ChartHandle } from './chart-engine';
import { GraphView } from './graph-view';
import {
  GraphColors,
  GraphMeasure,
  graphIsEmpty,
  graphOption,
  graphRows,
  graphTotal,
} from './graph-view.model';
import { FakeChart, fakeChartFactory } from './testing/fake-chart';

const COLORS: GraphColors = {
  primary: 'p',
  info: 'i',
  accent: 'a',
  text: 't',
  muted: 'm',
  border: 'b',
  surface: 's',
  palette: ['c1', 'c2', 'c3'],
};
const MONTHS = ['nov. 2026', 'déc. 2026'];
const COUNT: GraphMeasure = {
  key: 'appointments',
  label: 'Rendez-vous',
  unit: 'count',
  values: [110, 120],
};
const AMOUNT: GraphMeasure = {
  key: 'revenue',
  label: 'Chiffre d’affaires',
  unit: 'amount',
  values: [22000, 0],
};

interface AxisOption {
  xAxis: { type: string; data: string[] };
  series: { type: string; data: number[]; itemStyle: { color: string } }[];
  tooltip: { formatter: (params: unknown) => string };
}

interface PieOption {
  color: string[];
  legend: { data: string[] };
  series: {
    type: string;
    radius: string[];
    data: { name: string; value: number; itemStyle?: { color: string } }[];
    label: { show?: boolean; formatter?: string };
  }[];
  tooltip: { formatter: (params: unknown) => string };
}

describe('GraphView (EF-54, Odoo-like graph view)', () => {
  let charts: FakeChart[];

  // setTheme('dark') sets data-theme on <html>, shared by every spec file of the worker.
  afterEach(() => document.documentElement.removeAttribute('data-theme'));

  async function render(measures: readonly GraphMeasure[] = [COUNT, AMOUNT]) {
    charts = [];
    TestBed.configureTestingModule({
      providers: [
        { provide: CHART_FACTORY, useValue: fakeChartFactory(charts) },
        inMemoryPreferences(),
      ],
    });
    const fixture = TestBed.createComponent(GraphView);
    fixture.componentRef.setInput('heading', 'Évolution mensuelle');
    fixture.componentRef.setInput('categoryLabel', 'Mois');
    fixture.componentRef.setInput('categories', MONTHS);
    fixture.componentRef.setInput('measures', measures);
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  function lastOption(): AxisOption & PieOption {
    const options = charts[charts.length - 1].options;
    return options[options.length - 1] as AxisOption & PieOption;
  }

  it('test_ef54_bar_and_line_options_use_categories_and_token_colours', () => {
    const bar = graphOption('bar', MONTHS, COUNT, COLORS) as AxisOption;
    expect(bar.xAxis).toMatchObject({ type: 'category', data: MONTHS });
    expect(bar.series[0]).toMatchObject({ type: 'bar', data: [110, 120] });
    expect(bar.series[0].itemStyle.color).toBe('p');
    const line = graphOption('line', MONTHS, AMOUNT, COLORS) as AxisOption;
    expect(line.series[0].type).toBe('line');
    expect(line.tooltip.formatter([{ marker: '', name: 'nov. 2026', value: 22000 }])).toBe(
      'nov. 2026<br/>Chiffre d’affaires : 22 000,00 MAD',
    );
  });

  it('test_ef54_pie_option_uses_the_palette_and_drops_zero_slices', () => {
    const pie = graphOption('pie', MONTHS, AMOUNT, COLORS) as PieOption;
    expect(pie.color).toEqual(['c1', 'c2', 'c3']);
    expect(pie.series[0].type).toBe('pie');
    expect(pie.series[0].data).toEqual([{ name: 'nov. 2026', value: 22000 }]);
    expect(pie.legend.data).toEqual(['nov. 2026']);
    expect(
      pie.tooltip.formatter({ marker: '', name: 'nov. 2026', value: 22000, percent: 100 }),
    ).toBe('nov. 2026 : 22 000,00 MAD (100 %)');
  });

  it('test_ef54_donut_shows_the_total_in_its_middle', () => {
    expect(graphTotal(COUNT)).toBe(230);
    const pie = graphOption('pie', MONTHS, COUNT, COLORS) as PieOption;
    expect(pie.series[0].radius).toEqual(['52%', '76%']);
    expect(pie.series[0].label.show).toBe(false);
    expect(pie.series[1].label.formatter).toBe('{total|230}\n{label|Rendez-vous}');
    expect(pie.legend.data).toEqual(MONTHS);
    const bare = graphOption('pie', MONTHS, COUNT, COLORS, null, false) as PieOption & {
      legend: { show: boolean };
      series: { center: string[] }[];
    };
    expect(bare.legend.show).toBe(false);
    expect(bare.series[0].center).toEqual(['50%', '50%']);
  });

  it('test_ef54_negative_month_is_no_slice_but_counts_in_the_total', () => {
    const credit: GraphMeasure = { ...AMOUNT, values: [22000, -500] };
    const pie = graphOption('pie', MONTHS, credit, COLORS) as PieOption;
    expect(pie.series[0].data).toEqual([{ name: 'nov. 2026', value: 22000 }]);
    expect(pie.legend.data).toEqual(['nov. 2026']);
    expect(pie.series[1].label.formatter).toContain('21 500,00 MAD');
  });

  it('test_ef54_category_colours_paint_bars_and_slices', () => {
    const bar = graphOption('bar', MONTHS, COUNT, COLORS, ['x', 'y']) as unknown as {
      series: { data: { value: number; itemStyle: { color: string } }[] }[];
    };
    expect(bar.series[0].data).toEqual([
      { value: 110, itemStyle: { color: 'x' } },
      { value: 120, itemStyle: { color: 'y' } },
    ]);
    const pie = graphOption('pie', MONTHS, COUNT, COLORS, ['x', 'y']) as PieOption;
    expect(pie.series[0].data.map((slice) => slice.itemStyle?.color)).toEqual(['x', 'y']);
  });

  it('test_ef54_empty_when_no_category_or_only_zeros', () => {
    expect(graphIsEmpty([], COUNT)).toBe(true);
    expect(graphIsEmpty(MONTHS, { ...COUNT, values: [0, 0] })).toBe(true);
    expect(graphIsEmpty(MONTHS, null)).toBe(true);
    expect(graphIsEmpty(MONTHS, COUNT)).toBe(false);
    expect(graphRows(MONTHS, AMOUNT)).toEqual([
      { label: 'nov. 2026', value: '22 000,00 MAD' },
      { label: 'déc. 2026', value: '0,00 MAD' },
    ]);
  });

  it('test_ef54_switch_bar_line_pie_redraws_with_the_chosen_type', async () => {
    const { fixture, root } = await render();
    expect(charts).toHaveLength(1);
    expect(lastOption().series[0].type).toBe('bar');
    const pressed = () =>
      [...root.querySelectorAll('[data-testid="graph-types"] button')].map((b) =>
        b.getAttribute('aria-pressed'),
      );
    expect(pressed()).toEqual(['true', 'false', 'false']);

    query<HTMLButtonElement>(root, '[data-testid="graph-type-line"]').click();
    fixture.detectChanges();
    await settle();
    expect(lastOption().series[0].type).toBe('line');
    expect(pressed()).toEqual(['false', 'true', 'false']);

    query<HTMLButtonElement>(root, '[data-testid="graph-type-pie"]').click();
    fixture.detectChanges();
    await settle();
    expect(lastOption().series[0].type).toBe('pie');
    expect(query(root, '[data-testid="graph-types"]').getAttribute('aria-label')).toBe(
      fr.charts.typeGroup,
    );
  });

  it('test_ef54_measure_picker_changes_the_measure_and_the_data_table', async () => {
    const { fixture, root } = await render();
    const table = () => query(root, '[data-testid="graph-data"]');
    expect(table().textContent).toContain('Rendez-vous');
    expect(table().querySelector('caption')?.textContent).toContain('Évolution mensuelle');
    const select = query<HTMLSelectElement>(root, '[data-testid="graph-measure"]');
    select.value = 'revenue';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    await settle();
    expect(lastOption().series[0].data).toEqual([22000, 0]);
    expect(table().textContent).toContain('22 000,00 MAD');
  });

  it('test_ef54_single_measure_has_no_picker_and_zeros_show_the_empty_text', async () => {
    const { root } = await render([{ ...COUNT, values: [0, 0] }]);
    expect(root.querySelector('[data-testid="graph-measure"]')).toBeNull();
    expect(query(root, '[data-testid="graph-empty"]').textContent?.trim()).toBe(
      fr.charts.emptyGraph,
    );
    expect(charts).toHaveLength(0);
  });

  it('test_ef54_redrawn_on_theme_change_and_disposed', async () => {
    const { fixture } = await render();
    expect(charts[0].options).toHaveLength(1);
    TestBed.inject(ThemeService).setTheme('dark');
    // The redraw is an effect: flush it, then wait for it explicitly (1 s at most) rather
    // than hoping one macrotask is enough on a loaded CPU.
    TestBed.tick();
    fixture.detectChanges();
    await vi.waitFor(() => expect(charts[0].options).toHaveLength(2), { timeout: 1_000 });
    fixture.destroy();
    expect(charts[0].disposed).toBe(true);
  });

  it('test_s9_4_graph_load_failure_offers_retry', async () => {
    let calls = 0;
    const chart: ChartHandle = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CHART_FACTORY,
          useValue: () =>
            ++calls === 1 ? Promise.reject(new Error('chunk')) : Promise.resolve(chart),
        },
      ],
    });
    const fixture = TestBed.createComponent(GraphView);
    fixture.componentRef.setInput('heading', 'Évolution');
    fixture.componentRef.setInput('categories', MONTHS);
    fixture.componentRef.setInput('measures', [COUNT]);
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(query(root, '[data-testid="chart-error"]').textContent).toContain(fr.charts.error);
    query<HTMLButtonElement>(root, '[data-testid="chart-retry"]').click();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="chart-error"]')).toBeNull();
    expect(chart.setOption).toHaveBeenCalled();
  });
});
