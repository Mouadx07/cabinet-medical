import {
  ChangeDetectionStrategy,
  Component,
  computed,
  forwardRef,
  input,
  signal,
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

export interface CheckboxOption<T extends string = string> {
  readonly value: T;
  readonly label: string;
}

/** Why an option cannot be ticked with the current ones; null when it can. */
export type BlockedReason<T extends string = string> = (
  value: T,
  selected: readonly T[],
) => string | null;

const TOOLTIP_WIDTH = 288;
const GUTTER = 8;

/**
 * Multiple choice of the kit: a named group of checkboxes bound to a form control holding the
 * ticked values, in the order of the options. An option that does not go with the ticked ones
 * is disabled and says why in a tooltip, on hover and on keyboard focus: it is therefore
 * `aria-disabled` (still focusable), not `disabled`; Escape hides the tooltip (WCAG 1.4.13).
 */
@Component({
  selector: 'mc-checkbox-group',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block', '(keydown.escape)': 'hideTip($event)' },
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => CheckboxGroup), multi: true },
  ],
  template: `
    <fieldset [id]="groupId()" [attr.aria-describedby]="describedBy()" (focusout)="onTouched()">
      <legend class="mb-1 text-sm font-medium text-text">{{ label() }}</legend>
      <div class="flex w-fit max-w-full flex-col gap-1">
        @for (option of states(); track option.value) {
          <div
            (mouseenter)="showTip(option.value, $event)"
            (mouseleave)="hideTip()"
            (focusin)="showTip(option.value, $event)"
            (focusout)="hideTip()"
          >
            <label
              class="flex min-h-8 items-center gap-2 text-sm"
              [class]="option.blocked ? 'cursor-not-allowed text-text-muted' : 'text-text'"
            >
              <input
                type="checkbox"
                class="h-4 w-4 shrink-0 accent-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                [id]="groupId() + '-' + option.value"
                [value]="option.value"
                [checked]="option.checked"
                [disabled]="disabled()"
                [attr.aria-disabled]="option.blocked ? true : null"
                [attr.aria-invalid]="error() ? true : null"
                [attr.aria-describedby]="option.blocked ? tipId(option.value) : null"
                (click)="onClick(option.value, $event)"
              />
              {{ option.label }}
            </label>
            @if (option.blocked; as reason) {
              <div
                role="tooltip"
                data-testid="blocked-tooltip"
                class="fixed z-50 rounded-control border border-border bg-surface p-3 text-12 text-text shadow-overlay"
                [id]="tipId(option.value)"
                [hidden]="tip() !== option.value"
                [style.top.px]="position().top"
                [style.left.px]="position().left"
                [style.max-width.px]="tipWidth"
              >
                {{ reason }}
              </div>
            }
          </div>
        }
      </div>
    </fieldset>
    @if (hint()) {
      <p [id]="groupId() + '-hint'" class="mt-1 text-xs text-text-muted">{{ hint() }}</p>
    }
    @if (error()) {
      <p [id]="groupId() + '-error'" class="mt-1 text-xs font-medium text-danger">
        {{ error() }}
      </p>
    }
  `,
})
export class CheckboxGroup<T extends string = string> implements ControlValueAccessor {
  readonly groupId = input.required<string>();
  readonly label = input.required<string>();
  readonly options = input.required<readonly CheckboxOption<T>[]>();
  readonly blockedReason = input<BlockedReason<T>>(() => null);
  readonly hint = input<string | null>(null);
  readonly error = input<string | null>(null);

  protected readonly tipWidth = TOOLTIP_WIDTH;
  protected readonly disabled = signal(false);
  private readonly selected = signal<readonly T[]>([]);
  /** The option whose tooltip is shown. */
  protected readonly tip = signal<T | null>(null);
  protected readonly position = signal({ top: 0, left: 0 });

  protected readonly states = computed(() => {
    const selected = this.selected();
    const reasonOf = this.blockedReason();
    return this.options().map((option) => {
      const checked = selected.includes(option.value);
      // A ticked option can always be unticked.
      return { ...option, checked, blocked: checked ? null : reasonOf(option.value, selected) };
    });
  });
  protected readonly describedBy = computed(() => {
    const ids = [this.hint() ? 'hint' : null, this.error() ? 'error' : null].filter(Boolean);
    return ids.length > 0 ? ids.map((id) => `${this.groupId()}-${id}`).join(' ') : null;
  });

  private onChange: (value: T[]) => void = () => undefined;
  protected onTouched: () => void = () => undefined;

  writeValue(value: readonly T[] | null): void {
    this.selected.set(value ?? []);
  }

  registerOnChange(fn: (value: T[]) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.disabled.set(disabled);
  }

  protected tipId(value: T): string {
    return `${this.groupId()}-${value}-blocked`;
  }

  protected onClick(value: T, event: Event): void {
    const state = this.states().find((option) => option.value === value);
    if (!state || state.blocked) {
      event.preventDefault(); // stays unticked, whether clicked or toggled with Space
      return;
    }
    const next = this.states()
      .filter((option) => (option.value === value ? !option.checked : option.checked))
      .map((option) => option.value);
    this.selected.set(next);
    this.onChange(next);
  }

  protected showTip(value: T, event: Event): void {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const maxLeft = Math.max(GUTTER, window.innerWidth - TOOLTIP_WIDTH - GUTTER);
    // Beside the options (all as wide as the widest): below, it would cover the next one and
    // take its clicks.
    this.position.set({ top: rect.top, left: Math.min(rect.right, maxLeft) });
    this.tip.set(value);
  }

  /** Escape closes an open tooltip only, not the dialog around the group. */
  protected hideTip(event?: Event): void {
    const open = this.states().some((option) => option.blocked && option.value === this.tip());
    if (event && open) event.stopPropagation();
    this.tip.set(null);
  }
}
