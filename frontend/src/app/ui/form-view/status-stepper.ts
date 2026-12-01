import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { LucideCheck } from '@lucide/angular';

import { fr } from '../../i18n/fr';
import { StatusOption } from './status-control';

/**
 * Numbered stepper of a record with a validation workflow (consultation, prescription,
 * invoice: « Brouillon → Émise → Payée »), D-42 / cahier §9.3: steps joined by a line, the
 * current one in primary, the past ones checked. Steps the API allows from the current
 * one (`allowed`) are buttons that emit `statusChange`; the screen calls the transition.
 */
@Component({
  selector: 'mc-status-stepper',
  imports: [LucideCheck],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex' },
  template: `
    <ol [attr.aria-label]="label()" [attr.aria-busy]="pending()" class="flex items-center">
      @for (step of steps(); track step.value; let index = $index; let last = $last) {
        <li class="flex items-center" data-testid="step" [attr.data-value]="step.value">
          @if (canGo(step.value)) {
            <button
              type="button"
              data-testid="step-action"
              [attr.aria-label]="text.goTo(step.label)"
              [disabled]="pending()"
              class="flex items-center gap-2 rounded-control px-1.5 py-1 text-13 font-medium text-text hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-60"
              (click)="statusChange.emit(step.value)"
            >
              <span [class]="circleClass('next')" aria-hidden="true">{{ index + 1 }}</span>
              {{ step.label }}
            </button>
          } @else {
            <span
              class="flex items-center gap-2 px-1.5 py-1 text-13"
              [attr.aria-current]="index === currentIndex() ? 'step' : null"
              [class]="
                index === currentIndex()
                  ? 'font-semibold text-primary'
                  : index < currentIndex()
                    ? 'text-text'
                    : 'text-text-muted'
              "
            >
              <span [class]="circleClass(stateOf(index))" aria-hidden="true">
                @if (index < currentIndex()) {
                  <svg lucideCheck [size]="13" [strokeWidth]="3"></svg>
                } @else {
                  {{ index + 1 }}
                }
              </span>
              {{ step.label }}
              @if (index < currentIndex()) {
                <span class="sr-only">{{ text.done }}</span>
              }
            </span>
          }
          @if (!last) {
            <span
              aria-hidden="true"
              class="mx-1 h-0.5 w-6 rounded-pill"
              [class]="index < currentIndex() ? 'bg-primary' : 'bg-border-strong'"
            ></span>
          }
        </li>
      }
    </ol>
  `,
})
export class StatusStepper {
  /** Accessible name (« Statut de la facture »). */
  readonly label = input.required<string>();
  readonly steps = input.required<readonly StatusOption[]>();
  readonly value = input.required<string>();
  /** States reachable from the current one, as returned by the API. */
  readonly allowed = input<readonly string[]>([]);
  readonly pending = input(false);

  readonly statusChange = output<string>();

  protected readonly text = fr.formView;
  protected readonly currentIndex = computed(() =>
    this.steps().findIndex((step) => step.value === this.value()),
  );

  protected canGo(value: string): boolean {
    return value !== this.value() && this.allowed().includes(value);
  }

  protected stateOf(index: number): 'done' | 'current' | 'todo' {
    const current = this.currentIndex();
    return index < current ? 'done' : index === current ? 'current' : 'todo';
  }

  protected circleClass(state: 'done' | 'current' | 'todo' | 'next'): string {
    const base =
      'flex size-6 shrink-0 items-center justify-center rounded-full text-12 font-bold tabular-nums';
    switch (state) {
      case 'done':
        return `${base} bg-primary-tint text-primary`;
      case 'current':
        return `${base} bg-primary text-on-primary`;
      case 'next':
        return `${base} border border-primary text-primary`;
      default:
        return `${base} border border-border-strong text-text-muted`;
    }
  }
}
