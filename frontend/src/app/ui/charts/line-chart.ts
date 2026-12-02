import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';

import { ThemeService } from '../../core/theme/theme.service';
import { fr } from '../../i18n/fr';
import { SECONDARY_BUTTON_CLASS } from '../buttons/button-classes';
import { CHART_FACTORY, ChartHandle } from './chart-engine';
import {
  ChartSeries,
  ChartThreshold,
  chartRows,
  lineChartOption,
  readChartColors,
} from './line-chart.model';

/**
 * Time line chart of the view kit (EF-23 vital-sign curves), drawn with Apache ECharts.
 * Colours come from the design tokens and are re-read when the theme changes; the values
 * are also given as a visually hidden table for screen readers (WCAG 1.1.1).
 */
@Component({
  selector: 'mc-line-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-2 rounded-card border border-border bg-surface p-4' },
  template: `
    <h3 class="text-14 font-bold" [id]="headingId">{{ heading() }}</h3>
    @if (empty()) {
      <p class="text-13 text-text-muted" data-testid="chart-empty">{{ emptyText() }}</p>
    } @else {
      <div
        #canvas
        role="img"
        data-testid="chart-canvas"
        [attr.aria-labelledby]="headingId"
        class="h-48 w-full"
      ></div>
      @if (failed()) {
        <div role="alert" class="flex flex-wrap items-center gap-3" data-testid="chart-error">
          <p class="text-13 text-text-muted">{{ text.error }}</p>
          <button
            type="button"
            [class]="secondaryClass"
            data-testid="chart-retry"
            (click)="retry()"
          >
            {{ text.retry }}
          </button>
        </div>
      }
      <table class="sr-only" data-testid="chart-data">
        <caption>
          {{
            text.dataCaption(heading())
          }}
        </caption>
        <thead>
          <tr>
            <th scope="col">{{ text.date }}</th>
            @for (s of series(); track s.name) {
              <th scope="col">{{ s.name }} ({{ unit() }})</th>
            }
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row.date + $index) {
            <tr>
              <th scope="row">{{ row.date }}</th>
              @for (value of row.values; track $index) {
                <td>{{ value }}</td>
              }
            </tr>
          }
        </tbody>
      </table>
      @if (thresholds().length > 0) {
        <p class="text-12 text-text-muted">
          @for (t of thresholds(); track t.value; let last = $last) {
            {{ text.threshold(t.label) }}{{ last ? '' : ' · ' }}
          }
        </p>
      }
    }
  `,
})
export class LineChart {
  readonly heading = input.required<string>();
  readonly unit = input.required<string>();
  readonly series = input.required<readonly ChartSeries[]>();
  readonly thresholds = input<readonly ChartThreshold[]>([]);
  readonly emptyText = input<string>(fr.charts.empty);

  protected readonly text = fr.charts;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  private static nextId = 0;
  protected readonly headingId = `mc-line-chart-${LineChart.nextId++}`;

  private readonly factory = inject(CHART_FACTORY);
  private readonly theme = inject(ThemeService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly canvas = viewChild<ElementRef<HTMLElement>>('canvas');
  private readonly chart = signal<ChartHandle | null>(null);
  protected readonly failed = signal(false);
  /** Bumped by « Réessayer »: the chart is created again in the same box. */
  private readonly attempt = signal(0);

  protected readonly empty = computed(() => this.series().every((s) => s.points.length === 0));
  protected readonly rows = computed(() => chartRows(this.series()));

  constructor() {
    let destroyed = false;
    let observer: ResizeObserver | null = null;
    let box: HTMLElement | null = null;
    let lastAttempt = 0;
    inject(DestroyRef).onDestroy(() => {
      destroyed = true;
      observer?.disconnect();
      this.chart()?.dispose();
    });

    // One chart per rendered box: created when the box appears, dropped when it goes.
    effect(() => {
      const element = this.canvas()?.nativeElement ?? null;
      const attempt = this.attempt();
      if (element === box && attempt === lastAttempt) return;
      box = element;
      lastAttempt = attempt;
      observer?.disconnect();
      untracked(() => this.chart())?.dispose();
      this.chart.set(null);
      if (!element) return;
      this.failed.set(false);
      this.factory(element)
        .then((chart) => {
          if (destroyed || box !== element || lastAttempt !== attempt) {
            chart.dispose();
            return;
          }
          this.chart.set(chart);
          if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(() => chart.resize());
            observer.observe(element);
          }
        })
        .catch(() => {
          if (box === element && lastAttempt === attempt) this.failed.set(true);
        });
    });

    // Draws (again) when the data or the theme changes.
    effect(() => {
      const chart = this.chart();
      this.theme.theme();
      const series = this.series();
      const thresholds = this.thresholds();
      const unit = this.unit();
      if (!chart) return;
      chart.setOption(
        lineChartOption(series, thresholds, unit, readChartColors(this.host.nativeElement)),
        true,
      );
    });
  }

  protected retry(): void {
    this.attempt.update((n) => n + 1);
  }
}
