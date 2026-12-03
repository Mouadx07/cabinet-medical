import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { fr } from '../../i18n/fr';
import { formatNumber } from '../format/format';
import { SPARK_HEIGHT, SPARK_WIDTH, TrendPoint, lastMonths, sparkline } from './vital-trend.model';

/**
 * Vital-sign trend (D-42 signature component; patient record, consultation): the latest
 * value — in warning colour when abnormal — and a small line chart of the last 6 months
 * with the alert threshold as a dashed line. The caller decides what is abnormal (RG-15).
 */
@Component({
  selector: 'mc-vital-trend',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-1.5 rounded-card bg-surface-muted px-4 py-3.5' },
  template: `
    <h3 class="text-14 font-bold">{{ heading() }}</h3>
    @if (shown().length > 0) {
      <p class="flex items-baseline gap-1.5">
        <span
          data-testid="vital-trend-value"
          [attr.data-abnormal]="abnormal()"
          class="font-display text-20 font-extrabold tabular-nums"
          [class]="abnormal() ? 'text-warning' : 'text-text'"
          >{{ value() }}</span
        >
        <span class="text-12 text-text-muted">{{ caption() }}</span>
        @if (abnormal()) {
          <span class="sr-only">({{ text.abnormal }})</span>
        }
      </p>
      <svg
        [attr.viewBox]="viewBox"
        width="100%"
        [attr.height]="height"
        preserveAspectRatio="none"
        role="img"
        [attr.aria-label]="summary()"
        data-testid="vital-trend-chart"
      >
        @if (geometry().thresholdY; as y) {
          <line
            data-testid="vital-trend-threshold"
            x1="0"
            [attr.y1]="y"
            [attr.x2]="width"
            [attr.y2]="y"
            class="text-accent"
            stroke="currentColor"
            stroke-dasharray="3 3"
            stroke-width="1"
            vector-effect="non-scaling-stroke"
          />
        }
        <polyline
          [attr.points]="geometry().points"
          fill="none"
          class="text-primary"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-linejoin="round"
          vector-effect="non-scaling-stroke"
        />
        @if (geometry().last; as last) {
          <!-- A zero-length round-capped line, not a circle: the SVG stretches to its box
               (preserveAspectRatio none), which would draw a circle as an ellipse. -->
          <line
            data-testid="vital-trend-last"
            [attr.x1]="last.x"
            [attr.y1]="last.y"
            [attr.x2]="last.x"
            [attr.y2]="last.y"
            [class]="abnormal() ? 'text-warning' : 'text-primary'"
            stroke="currentColor"
            stroke-width="7"
            stroke-linecap="round"
            vector-effect="non-scaling-stroke"
          />
        }
      </svg>
      <p class="text-12 text-text-muted">{{ note() }}</p>
    } @else {
      <p class="text-13 text-text-muted" data-testid="vital-trend-empty">{{ text.empty }}</p>
    }
  `,
})
export class VitalTrend {
  readonly heading = input.required<string>();
  /** Lower-case name for the chart's text alternative (« la tension systolique »). */
  readonly seriesLabel = input.required<string>();
  readonly unit = input.required<string>();
  /** Measures of the drawn series, any order; only the last 6 months are drawn. */
  readonly points = input.required<readonly TrendPoint[]>();
  /** Latest value as displayed (« 145/92 »); default: the latest measure. */
  readonly display = input<string | null>(null);
  readonly threshold = input<number | null>(null);
  readonly abnormal = input(false);
  /** Reference date of the 6-month window (tests); default now. */
  readonly now = input<Date | null>(null);

  protected readonly text = fr.vitalTrend;
  protected readonly width = SPARK_WIDTH;
  protected readonly height = SPARK_HEIGHT;
  protected readonly viewBox = `0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`;

  protected readonly shown = computed(() =>
    lastMonths(this.points(), undefined, this.now() ?? new Date()),
  );
  protected readonly geometry = computed(() => sparkline(this.shown(), this.threshold()));
  private readonly latest = computed(() => this.shown().at(-1) ?? null);
  protected readonly value = computed(
    () => this.display() ?? formatNumber(this.latest()?.value ?? null),
  );
  protected readonly caption = computed(() => {
    const latest = this.latest();
    if (!latest) return '';
    const day = new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      timeZone: 'Africa/Casablanca',
    }).format(new Date(latest.date));
    return `${this.unit()} · ${day}`;
  });
  protected readonly summary = computed(() => {
    const shown = this.shown();
    const unit = this.unit();
    return this.text.summary(
      this.seriesLabel(),
      `${formatNumber(shown[0]?.value ?? null)} ${unit}`,
      `${formatNumber(shown.at(-1)?.value ?? null)} ${unit}`,
    );
  });
  protected readonly note = computed(() => {
    const threshold = this.threshold();
    return threshold === null
      ? this.text.period
      : this.text.thresholdNote(`${formatNumber(threshold)} ${this.unit()}`);
  });
}
