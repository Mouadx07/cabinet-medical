import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { LucideDynamicIcon, LucideIconInput, LucideInfo } from '@lucide/angular';

import { fr } from '../../i18n/fr';
import { KpiTone, KpiUnit, formatKpiValue, sparkline } from './kpi-card.model';

const SPARK_WIDTH = 120;
const SPARK_HEIGHT = 40;

/**
 * Indicator card of the kit (dashboards, EF-52 → EF-55): an icon on a tinted tile, the value,
 * the label, the rate's detail, an optional sparkline of the recent trend and the formula.
 * The formula shows on hover of the card and on keyboard focus of the « i » button (EF-55,
 * WCAG 1.4.13: it stays while hovered and Escape hides it); screen readers get it as the
 * button's description. Colours are design tokens only (D-06, D-42).
 */
@Component({
  selector: 'mc-kpi-card',
  imports: [LucideDynamicIcon, LucideInfo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'relative flex flex-col gap-3 rounded-card border border-border bg-surface p-5 ' +
      'transition-shadow duration-fast hover:shadow-hover',
    'data-testid': 'kpi-card',
    '[attr.data-kpi]': 'key()',
    '(mouseenter)': 'show()',
    '(mouseleave)': 'hide()',
    '(focusin)': 'show()',
    '(focusout)': 'hide()',
    '(keydown.escape)': 'hide()',
  },
  template: `
    <div class="flex items-start gap-3">
      @if (icon(); as glyph) {
        <span
          class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control"
          data-testid="kpi-icon"
          aria-hidden="true"
          [attr.data-tone]="tone()"
          [style.background-color]="tint()"
          [style.color]="ink()"
        >
          <svg [lucideIcon]="glyph" [size]="20" [strokeWidth]="2"></svg>
        </span>
      }
      <div class="flex min-w-0 flex-1 justify-end">
        @if (spark(); as s) {
          <svg
            data-testid="kpi-sparkline"
            aria-hidden="true"
            class="h-10 w-full max-w-[7.5rem]"
            preserveAspectRatio="none"
            [attr.viewBox]="viewBox"
            [style.color]="ink()"
          >
            <path [attr.d]="s.area" fill="currentColor" fill-opacity="0.12" />
            <path
              [attr.d]="s.line"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linejoin="round"
              stroke-linecap="round"
              vector-effect="non-scaling-stroke"
            />
          </svg>
        }
      </div>
      <button
        type="button"
        data-testid="kpi-formula-button"
        class="-me-1 -mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-pill text-text-muted hover:bg-surface-muted hover:text-text"
        [attr.aria-label]="text.formulaOf(label())"
        [attr.aria-describedby]="formulaId"
        [attr.aria-expanded]="open()"
      >
        <svg lucideInfo [size]="16" aria-hidden="true"></svg>
      </button>
    </div>
    <div class="flex flex-col gap-0.5">
      <p
        class="font-display text-[1.75rem] leading-none font-extrabold tracking-tight text-text tabular-nums"
        data-testid="kpi-value"
      >
        {{ display() }}
      </p>
      <p class="mt-1 text-14 font-medium text-text-muted" data-testid="kpi-label">
        {{ label() }}
      </p>
      @if (ratio(); as r) {
        <p class="text-12 text-text-muted tabular-nums" data-testid="kpi-ratio">{{ r }}</p>
      }
      @if (spark() && trendLabel()) {
        <p class="sr-only" data-testid="kpi-trend-label">{{ trendLabel() }}</p>
      }
    </div>
    <p
      role="tooltip"
      data-testid="kpi-formula"
      [id]="formulaId"
      [hidden]="!open()"
      class="absolute inset-x-3 top-full z-10 mt-1 rounded-control border border-border bg-surface p-3 text-12 text-text shadow-overlay"
    >
      <span class="font-semibold">{{ text.formula }}</span> {{ formula() }}
    </p>
  `,
})
export class KpiCard {
  readonly key = input<string>('');
  readonly label = input.required<string>();
  readonly value = input.required<string | null>();
  readonly unit = input.required<KpiUnit>();
  readonly formula = input.required<string>();
  readonly numerator = input<number | null>(null);
  readonly denominator = input<number | null>(null);
  /** Lucide icon of the tile (decorative: the label names the indicator). */
  readonly icon = input<LucideIconInput | null>(null);
  readonly tone = input<KpiTone>('teal');
  /** Recent values, oldest first (two at least to draw the sparkline). */
  readonly trend = input<readonly number[]>([]);
  /** What the sparkline shows, for screen readers (« Évolution sur 12 mois… »). */
  readonly trendLabel = input<string>('');

  protected readonly text = fr.kpi;
  protected readonly viewBox = `0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`;
  private static nextId = 0;
  protected readonly formulaId = `mc-kpi-formula-${KpiCard.nextId++}`;
  protected readonly open = signal(false);

  protected readonly display = computed(() => formatKpiValue(this.value(), this.unit()));
  protected readonly tint = computed(() => `var(--mc-tile-${this.tone()}-tint)`);
  protected readonly ink = computed(() => `var(--mc-tile-${this.tone()}-ink)`);
  protected readonly spark = computed(() => sparkline(this.trend(), SPARK_WIDTH, SPARK_HEIGHT));
  /** « 3 sur 20 » under a rate, so the percentage can be checked. */
  protected readonly ratio = computed(() => {
    const numerator = this.numerator();
    const denominator = this.denominator();
    return numerator === null || denominator === null
      ? null
      : this.text.ratio(numerator, denominator);
  });

  protected show(): void {
    this.open.set(true);
  }

  protected hide(): void {
    this.open.set(false);
  }
}
