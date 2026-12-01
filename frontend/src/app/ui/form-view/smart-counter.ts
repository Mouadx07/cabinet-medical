import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Params, RouterLink } from '@angular/router';

import { NumericValue, formatMoney, formatNumber } from '../format/format';

/**
 * Row of smart counters at the top of a form (cahier §9.3 « boutons intelligents »,
 * D-42 smart counters): one column per counter from 768 px, two below.
 */
@Component({
  selector: 'mc-smart-counters',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'list',
    '[attr.aria-label]': 'label()',
    class: 'grid grid-cols-2 gap-3 md:grid-cols-[repeat(auto-fit,minmax(130px,1fr))]',
  },
  template: `<ng-content />`,
})
export class SmartCounters {
  /** Accessible name of the row (« Activité du patient »). */
  readonly label = input<string | null>(null);
}

/**
 * Smart counter: a card with a big number and its label (« 3 Rendez-vous »), opening the
 * list filtered on the record (`link` + `queryParams`). With `amount`, the value is a
 * MAD amount (« 450,00 MAD dû ») shown in the danger colour when it is above zero.
 */
@Component({
  selector: 'mc-smart-counter',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'listitem', class: 'block' },
  template: `
    <a
      data-testid="smart-counter"
      [routerLink]="link()"
      [queryParams]="queryParams()"
      class="flex h-full flex-col gap-0.5 rounded-card border border-border bg-surface px-3.5 py-3 transition-shadow duration-fast hover:shadow-hover"
    >
      <span
        data-testid="smart-counter-value"
        class="font-display text-20 font-extrabold tabular-nums"
        [class.text-danger]="due()"
        [class.text-text]="!due()"
        >{{ display() }}</span
      >
      <span class="text-12 text-text-muted">{{ label() }}</span>
    </a>
  `,
})
export class SmartCounter {
  /** Count shown when `amount` is not set (« 3 »). */
  readonly count = input<NumericValue>(null);
  /** Amount due in MAD (decimal string of the API); takes precedence over `count`. */
  readonly amount = input<NumericValue>(null);
  readonly label = input.required<string>();
  /** List the counter opens (« /patients/… » or « /billing »). */
  readonly link = input.required<string | readonly unknown[]>();
  /** Filter of that list (« ?patient=<uuid> »). */
  readonly queryParams = input<Params | null>(null);

  protected readonly isAmount = computed(() => {
    const amount = this.amount();
    return amount !== null && amount !== undefined && amount !== '';
  });
  protected readonly display = computed(() =>
    this.isAmount() ? formatMoney(this.amount()) : formatNumber(this.count()),
  );
  /** D-42: money in the danger colour when the amount due is above zero. */
  protected readonly due = computed(() => this.isAmount() && Number(this.amount()) > 0);
}
