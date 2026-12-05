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
import { LucideChartColumn, LucideChartLine, LucideChartPie } from '@lucide/angular';

import { ThemeService } from '../../core/theme/theme.service';
import { fr } from '../../i18n/fr';
import { SECONDARY_BUTTON_CLASS } from '../buttons/button-classes';
import { INPUT_CLASS } from '../forms/form-field';
import { CHART_FACTORY, ChartHandle } from './chart-engine';
import {
  GRAPH_TYPES,
  GraphMeasure,
  GraphType,
  graphIsEmpty,
  graphOption,
  graphRows,
  readGraphColors,
  readTokens,
} from './graph-view.model';

const SWITCH_BUTTON =
  'inline-flex h-9 items-center gap-1.5 px-3 text-13 font-medium transition-colors ' +
  'duration-fast first:rounded-s-control last:rounded-e-control';

/**
 * Graph view of the kit (Odoo-like « Graphique »): one measure by category, drawn as bars,
 * a line or a pie with Apache ECharts. A measure picker appears when there are several
 * measures. Colours come from the design tokens and are re-read when the theme changes; the
 * values are also given as a visually hidden table for screen readers (WCAG 1.1.1).
 */
@Component({
  selector: 'mc-graph-view',
  imports: [LucideChartColumn, LucideChartLine, LucideChartPie],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3 rounded-card border border-border bg-surface p-4' },
  template: `
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h3 class="text-14 font-bold" [id]="headingId">{{ heading() }}</h3>
      <div class="flex flex-wrap items-center gap-3">
        @if (measures().length > 1) {
          <label class="flex items-center gap-2 text-13 text-text-muted" [for]="measureId">
            {{ text.measure }}
            <select
              [id]="measureId"
              data-testid="graph-measure"
              [class]="inputClass + ' h-9 w-auto'"
              (change)="measureKey.set($any($event.target).value)"
            >
              @for (m of measures(); track m.key) {
                <option [value]="m.key" [selected]="m.key === measure()?.key">{{ m.label }}</option>
              }
            </select>
          </label>
        }
        <div
          role="group"
          class="inline-flex rounded-control border border-border-strong"
          data-testid="graph-types"
          [attr.aria-label]="text.typeGroup"
        >
          @for (t of types; track t) {
            <button
              type="button"
              [attr.data-testid]="'graph-type-' + t"
              [attr.aria-pressed]="type() === t"
              [class]="
                switchClass +
                (type() === t
                  ? ' bg-primary-tint text-primary'
                  : ' bg-surface text-text hover:bg-surface-muted')
              "
              (click)="chosenType.set(t)"
            >
              @switch (t) {
                @case ('bar') {
                  <svg lucideChartColumn [size]="16" aria-hidden="true"></svg>
                }
                @case ('line') {
                  <svg lucideChartLine [size]="16" aria-hidden="true"></svg>
                }
                @case ('pie') {
                  <svg lucideChartPie [size]="16" aria-hidden="true"></svg>
                }
              }
              {{ text.types[t] }}
            </button>
          }
        </div>
      </div>
    </div>
    @if (empty()) {
      <p class="py-8 text-center text-13 text-text-muted" data-testid="graph-empty">
        {{ emptyText() }}
      </p>
    } @else {
      <div
        #canvas
        role="img"
        data-testid="graph-canvas"
        [attr.aria-labelledby]="headingId"
        class="h-72 w-full"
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
      @if (measure(); as current) {
        <table class="sr-only" data-testid="graph-data">
          <caption>
            {{
              text.graphCaption(heading(), current.label)
            }}
          </caption>
          <thead>
            <tr>
              <th scope="col">{{ categoryLabel() }}</th>
              <th scope="col">{{ current.label }}</th>
            </tr>
          </thead>
          <tbody>
            @for (row of rows(); track row.label + $index) {
              <tr>
                <th scope="row">{{ row.label }}</th>
                <td>{{ row.value }}</td>
              </tr>
            }
          </tbody>
        </table>
      }
    }
  `,
})
export class GraphView {
  readonly heading = input.required<string>();
  /** Category names, in order (months, statuses…). */
  readonly categories = input.required<readonly string[]>();
  /** Header of the category column of the accessible table. */
  readonly categoryLabel = input<string>(fr.charts.category);
  readonly measures = input.required<readonly GraphMeasure[]>();
  readonly initialType = input<GraphType>('bar');
  /** CSS custom properties colouring each category (bars and slices), e.g. status colours. */
  readonly categoryTokens = input<readonly string[] | null>(null);
  /** Legend of the donut; off when a list next to the graph already names the colours. */
  readonly showLegend = input(true);
  readonly emptyText = input<string>(fr.charts.emptyGraph);

  protected readonly text = fr.charts;
  protected readonly types = GRAPH_TYPES;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly switchClass = SWITCH_BUTTON;
  private static nextId = 0;
  private readonly uid = GraphView.nextId++;
  protected readonly headingId = `mc-graph-view-${this.uid}`;
  protected readonly measureId = `mc-graph-measure-${this.uid}`;

  private readonly factory = inject(CHART_FACTORY);
  private readonly theme = inject(ThemeService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly canvas = viewChild<ElementRef<HTMLElement>>('canvas');
  private readonly chart = signal<ChartHandle | null>(null);
  protected readonly failed = signal(false);
  /** Bumped by « Réessayer »: the chart is created again in the same box. */
  private readonly attempt = signal(0);

  /** The type picked with the switch; the input's until then. */
  protected readonly chosenType = signal<GraphType | null>(null);
  protected readonly type = computed(() => this.chosenType() ?? this.initialType());
  /** The measure picked; the first one until then (or when it disappears). */
  protected readonly measureKey = signal<string | null>(null);
  protected readonly measure = computed<GraphMeasure | null>(() => {
    const measures = this.measures();
    return measures.find((m) => m.key === this.measureKey()) ?? measures[0] ?? null;
  });
  protected readonly empty = computed(() => graphIsEmpty(this.categories(), this.measure()));
  protected readonly rows = computed(() => {
    const measure = this.measure();
    return measure ? graphRows(this.categories(), measure) : [];
  });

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

    // Draws (again) when the data, the type, the measure or the theme changes.
    effect(() => {
      const chart = this.chart();
      this.theme.theme();
      const type = this.type();
      const categories = this.categories();
      const measure = this.measure();
      const tokens = this.categoryTokens();
      const legend = this.showLegend();
      if (!chart || !measure) return;
      const host = this.host.nativeElement;
      chart.setOption(
        graphOption(
          type,
          categories,
          measure,
          readGraphColors(host),
          tokens ? readTokens(host, tokens) : null,
          legend,
        ),
        true,
      );
    });
  }

  protected retry(): void {
    this.attempt.update((n) => n + 1);
  }
}
