import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/** One choice of the chips; `''` is usually « Tous ». */
export interface FilterChip<T extends string = string> {
  readonly value: T;
  readonly label: string;
}

const CHIP_CLASS =
  'rounded-pill border px-3 py-1 text-13 font-semibold transition-colors ' +
  'disabled:cursor-not-allowed disabled:opacity-60 ';

/**
 * Single-choice filter chips of the kit: « Risque : Tous · Élevé · Moyen · Faible ». A named
 * group of toggle buttons, as the calendar's modes: `aria-pressed` carries the choice, the
 * colour repeats it (WCAG 1.4.1). The page owns the value (usually in the URL).
 * `disabled` keeps only the first chip (« Tous ») available.
 */
@Component({
  selector: 'mc-filter-chips',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div role="group" class="flex flex-wrap items-center gap-1.5" [attr.aria-label]="label()">
      <span class="text-13 font-medium text-text-muted" aria-hidden="true">{{ label() }} :</span>
      @for (chip of chips(); track chip.value) {
        <button
          type="button"
          data-testid="filter-chip"
          [attr.data-value]="chip.value"
          [attr.aria-pressed]="chip.value === value()"
          [disabled]="disabled() && !$first"
          [class]="
            chipClass +
            (chip.value === value()
              ? 'border-primary bg-primary-tint text-primary'
              : 'border-border bg-surface text-text enabled:hover:bg-surface-muted')
          "
          (click)="choose(chip.value)"
        >
          {{ chip.label }}
        </button>
      }
    </div>
  `,
})
export class FilterChips<T extends string = string> {
  readonly label = input.required<string>();
  readonly chips = input.required<readonly FilterChip<T>[]>();
  readonly value = input.required<T>();
  readonly disabled = input(false);
  readonly valueChange = output<T>();

  protected readonly chipClass = CHIP_CLASS;

  protected choose(value: T): void {
    if (value !== this.value()) this.valueChange.emit(value);
  }
}
