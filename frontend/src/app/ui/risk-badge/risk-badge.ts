import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';

import { fr } from '../../i18n/fr';

/** Level of a no-show forecast (EF-74, D-65): the API's `faible` / `moyen` / `élevé`. */
export type RiskLevel = 'faible' | 'moyen' | 'élevé';

/** What the badge shows of one appointment's forecast: its level and top factors. */
export interface RiskForecast {
  readonly level: RiskLevel;
  /** At most 3 French labels, strongest first (no clinical content). */
  readonly factors: readonly string[];
}

const text = fr.riskBadge;

/** Ink/tint pairs of the contrast check (scripts/check-contrast.mjs), as the status badge. */
const LEVEL_CLASS: Record<RiskLevel, string> = {
  faible: 'bg-surface-muted text-text-muted',
  moyen: 'bg-warning-tint text-warning',
  élevé: 'bg-danger-tint text-danger',
};
const TOOLTIP_WIDTH = 288;
const GUTTER = 8;

/** « Vérifier que le rappel est prévu » / « Appeler le patient pour confirmer »; none if low. */
export function suggestedAction(level: RiskLevel): string | null {
  return level === 'faible' ? null : text.actions[level];
}

/** The sentence a screen reader hears on a calendar item: « Prévision : risque … élevé. » */
export function riskSentence(level: RiskLevel): string {
  return text.sentence(level);
}

/**
 * No-show forecast badge of the kit (EF-74, D-65): « Prévision : risque d’absence élevé ».
 * The text carries the level, the colour only repeats it (WCAG 1.4.1). Its tooltip — top
 * factors, « Prévision statistique, pas un fait » and, for moyen / élevé, the suggested
 * action — shows on hover and on keyboard focus of the badge, stays while hovered and
 * Escape hides it (WCAG 1.4.13, as the KPI card's formula). The tooltip is `position: fixed`
 * so a scrolling list or a card does not clip it. It suggests; it never acts on the
 * appointment. `pending` draws a skeleton while the forecast loads.
 */
@Component({
  selector: 'mc-risk-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'relative inline-flex max-w-full',
    '(mouseenter)': 'show()',
    '(mouseleave)': 'hide()',
    '(focusin)': 'show()',
    '(focusout)': 'hide()',
    '(keydown.escape)': 'hide()',
  },
  template: `
    @if (pending()) {
      <span
        data-testid="risk-badge-pending"
        class="inline-block h-6 w-44 max-w-full animate-pulse rounded-pill bg-surface-muted"
        role="img"
        [attr.aria-label]="text.pending"
      ></span>
    } @else if (forecast(); as current) {
      <button
        #trigger
        type="button"
        data-testid="risk-badge"
        [attr.data-level]="current.level"
        [attr.aria-describedby]="tooltipId"
        [attr.aria-expanded]="open()"
        [class]="classes()"
      >
        {{ label() }}
      </button>
      <div
        role="tooltip"
        data-testid="risk-tooltip"
        [id]="tooltipId"
        [hidden]="!open()"
        class="fixed z-50 flex flex-col gap-1.5 before:absolute before:inset-x-0 before:-top-1.5 before:h-1.5 before:content-[''] rounded-control border border-border bg-surface p-3 text-left text-12 font-normal text-text shadow-overlay"
        [style.top.px]="position().top"
        [style.left.px]="position().left"
        [style.width.px]="width"
      >
        <p class="font-semibold">{{ text.factors }}</p>
        @if (current.factors.length > 0) {
          <ul class="list-disc ps-4" data-testid="risk-factors">
            @for (factor of current.factors; track factor) {
              <li>{{ factor }}</li>
            }
          </ul>
        } @else {
          <p class="text-text-muted">{{ text.noFactor }}</p>
        }
        @if (action(); as suggestion) {
          <p data-testid="risk-action">
            <span class="font-semibold">{{ text.suggested }}</span> {{ suggestion }}
          </p>
        }
        <p class="text-text-muted" data-testid="risk-disclaimer">{{ text.disclaimer }}</p>
      </div>
    }
  `,
})
export class RiskBadge {
  readonly forecast = input<RiskForecast | null>(null);
  readonly pending = input(false);

  protected readonly text = text;
  protected readonly width = TOOLTIP_WIDTH;
  private static nextId = 0;
  protected readonly tooltipId = `mc-risk-tooltip-${RiskBadge.nextId++}`;
  protected readonly open = signal(false);
  protected readonly position = signal({ top: 0, left: 0 });

  protected readonly label = computed(() => text.label(this.forecast()?.level ?? 'faible'));
  protected readonly action = computed(() => {
    const forecast = this.forecast();
    return forecast ? suggestedAction(forecast.level) : null;
  });
  protected readonly classes = computed(
    () =>
      'inline-flex items-center rounded-pill px-2.5 py-1 text-left text-12 font-semibold ' +
      'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ' +
      LEVEL_CLASS[this.forecast()?.level ?? 'faible'],
  );

  private readonly trigger = viewChild<ElementRef<HTMLElement>>('trigger');
  /**
   * A scroll (of the page or of a list) moves the badge: the fixed tooltip follows it. It does
   * not close, since focusing an off-screen badge with Tab scrolls it into view.
   */
  private readonly onScroll = (): void => void this.place();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stopListening());
  }

  protected show(): void {
    if (!this.place()) return;
    if (!this.open()) window.addEventListener('scroll', this.onScroll, true);
    this.open.set(true);
  }

  /** Puts the tooltip under the badge, inside the viewport; false without a badge. */
  private place(): boolean {
    const trigger = this.trigger()?.nativeElement;
    if (!trigger) return false;
    const rect = trigger.getBoundingClientRect();
    const maxLeft = Math.max(GUTTER, window.innerWidth - TOOLTIP_WIDTH - GUTTER);
    this.position.set({
      top: rect.bottom + 4,
      left: Math.min(Math.max(rect.left, GUTTER), maxLeft),
    });
    return true;
  }

  protected hide(): void {
    this.stopListening();
    this.open.set(false);
  }

  private stopListening(): void {
    window.removeEventListener('scroll', this.onScroll, true);
  }
}
