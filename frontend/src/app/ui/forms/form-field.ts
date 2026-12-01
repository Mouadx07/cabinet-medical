import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  afterNextRender,
  input,
} from '@angular/core';
import { AbstractControl } from '@angular/forms';

import { fr } from '../../i18n/fr';
import { SERVER_ERROR_KEY } from '../../core/forms/apply-server-errors';

/**
 * Classes of a text input or a select, shared by every form so they all look and focus the
 * same. A `<select>` always matches `:read-only` in CSS, so the muted read-only background
 * applies to the other controls only.
 */
export const INPUT_CLASS =
  'block h-10 w-full rounded-control border border-border-strong bg-surface px-3 text-sm text-text ' +
  'placeholder:text-text-muted aria-[invalid=true]:border-danger disabled:opacity-60 ' +
  '[&:read-only:not(select)]:bg-surface-muted';

/**
 * French message of the first error of a touched control (cahier §9.4: errors appear when
 * the user leaves the field, or on submit once every control is marked touched).
 * A server message (applyServerErrors) wins over the local validators.
 */
export function controlError(control: AbstractControl | null): string | null {
  if (!control || !control.invalid || !control.touched) {
    return null;
  }
  const errors = control.errors ?? {};
  if (typeof errors[SERVER_ERROR_KEY] === 'string') return errors[SERVER_ERROR_KEY];
  if (errors['required']) return fr.validation.required;
  if (errors['email']) return fr.validation.email;
  if (errors['minlength']) {
    return fr.validation.minLength(
      (errors['minlength'] as { requiredLength: number }).requiredLength,
    );
  }
  if (errors['mismatch']) return fr.validation.passwordMismatch;
  // A screen's own validator may carry its French sentence (« CIN invalide : … »).
  const own = Object.values(errors).find((value): value is string => typeof value === 'string');
  return own ?? fr.validation.invalid;
}

/** Ids for `aria-describedby` of the input inside an `mc-form-field`. */
export function describedBy(fieldId: string, hint: boolean, error: string | null): string | null {
  const ids = [hint ? `${fieldId}-hint` : null, error ? `${fieldId}-error` : null].filter(Boolean);
  return ids.length > 0 ? ids.join(' ') : null;
}

/**
 * Moves the focus to the first invalid field of a form (cahier §9.4), after the next
 * render so the fields already carry `aria-invalid`. Call it after `markAllAsTouched()`.
 */
export function focusFirstInvalid(host: HTMLElement, injector: Injector): void {
  afterNextRender(() => host.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), {
    injector,
  });
}

/**
 * Label + projected input + hint + error, wired for screen readers: the input itself sets
 * `[id]="fieldId"`, `[attr.aria-invalid]` and `[attr.aria-describedby]="describedBy(...)"`.
 */
@Component({
  selector: 'mc-form-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <label [for]="fieldId()" class="mb-1 block text-sm font-medium text-text">{{ label() }}</label>
    <ng-content />
    @if (hint()) {
      <p [id]="fieldId() + '-hint'" class="mt-1 text-xs text-text-muted">{{ hint() }}</p>
    }
    @if (error()) {
      <p [id]="fieldId() + '-error'" class="mt-1 text-xs font-medium text-danger">
        {{ error() }}
      </p>
    }
  `,
})
export class FormField {
  readonly fieldId = input.required<string>();
  readonly label = input.required<string>();
  readonly hint = input<string | null>(null);
  readonly error = input<string | null>(null);
}
