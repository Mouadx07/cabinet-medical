import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  output,
} from '@angular/core';

/** One state of a record (`value` = API code, `label` = French text). */
export interface StatusOption {
  readonly value: string;
  readonly label: string;
}

/**
 * Segmented status control of a record with 3 states at most (patient), D-42 / cahier §9.3:
 * a rounded switch instead of Odoo's arrows. Only the states the API allows from the
 * current one (`allowed`) can be chosen; the others are disabled. Choosing one emits
 * `statusChange`: the screen calls the transition endpoint (and confirms a destructive one).
 * Keyboard: Tab enters on the current state, arrow keys move between enabled states.
 */
@Component({
  selector: 'mc-status-control',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex' },
  template: `
    <div
      role="radiogroup"
      [attr.aria-label]="label()"
      [attr.aria-busy]="pending()"
      class="inline-flex rounded-control bg-bg p-[3px] text-13"
    >
      @for (option of options(); track option.value) {
        <button
          type="button"
          role="radio"
          data-testid="status-option"
          [attr.data-value]="option.value"
          [attr.aria-checked]="option.value === value()"
          [attr.tabindex]="option.value === focusTarget() ? 0 : -1"
          [disabled]="!isEnabled(option.value)"
          class="rounded-chip px-3 py-1.5 transition-colors duration-fast disabled:cursor-not-allowed"
          [class]="
            option.value === value()
              ? 'bg-surface font-semibold text-primary ring-1 ring-border'
              : 'text-text-muted enabled:hover:text-text disabled:opacity-60'
          "
          (click)="choose(option.value)"
          (keydown)="onKey($event, option.value)"
        >
          @if (option.value === value()) {
            <span aria-hidden="true">● </span>
          }
          {{ option.label }}
        </button>
      }
    </div>
  `,
})
export class StatusControl {
  /** Accessible name (« Statut du patient »). */
  readonly label = input.required<string>();
  readonly options = input.required<readonly StatusOption[]>();
  /** Current state of the record. */
  readonly value = input.required<string>();
  /** States reachable from the current one, as returned by the API. */
  readonly allowed = input<readonly string[]>([]);
  /** A transition is waiting for the server: every option is disabled. */
  readonly pending = input(false);

  readonly statusChange = output<string>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** The roving tab stop: the current state, or the first enabled one. */
  protected readonly focusTarget = computed(() => {
    const current = this.value();
    if (this.options().some((option) => option.value === current)) {
      return current;
    }
    return this.options().find((option) => this.isEnabled(option.value))?.value ?? null;
  });

  protected isEnabled(value: string): boolean {
    if (this.pending()) {
      return false;
    }
    return value === this.value() || this.allowed().includes(value);
  }

  protected choose(value: string): void {
    if (value !== this.value() && this.isEnabled(value)) {
      this.statusChange.emit(value);
    }
  }

  /** Arrow keys move the focus between enabled states (WAI-ARIA radio group). */
  protected onKey(event: KeyboardEvent, from: string): void {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0;
    if (step === 0) {
      return;
    }
    event.preventDefault();
    const enabled = this.options().filter((option) => this.isEnabled(option.value));
    if (enabled.length === 0) {
      return;
    }
    const index = enabled.findIndex((option) => option.value === from);
    const next = enabled[(index + step + enabled.length) % enabled.length];
    [...this.host.nativeElement.querySelectorAll<HTMLElement>('[role="radio"]')]
      .find((radio) => radio.dataset['value'] === next.value)
      ?.focus();
  }
}
