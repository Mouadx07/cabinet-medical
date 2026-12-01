import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';

import { fr } from '../../i18n/fr';
import { INPUT_CLASS } from './form-field';

/**
 * Password input with a "Afficher / Masquer le mot de passe" toggle, used inside an
 * `mc-form-field` whose `fieldId` equals `inputId`.
 */
@Component({
  selector: 'mc-password-input',
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative block' },
  template: `
    <input
      [id]="inputId()"
      [type]="visible() ? 'text' : 'password'"
      [formControl]="control()"
      [attr.autocomplete]="autocomplete()"
      [class]="inputClass + ' pr-20'"
      [attr.aria-invalid]="invalid() ? true : null"
      [attr.aria-describedby]="describedBy()"
    />
    <button
      type="button"
      class="absolute inset-y-1 right-1 rounded-control px-2 text-xs font-medium text-primary hover:bg-bg"
      [attr.aria-controls]="inputId()"
      (click)="visible.set(!visible())"
    >
      {{ visible() ? text.hidePassword : text.showPassword
      }}<span class="sr-only">{{ text.passwordSuffix }}</span>
    </button>
  `,
})
export class PasswordInput {
  readonly inputId = input.required<string>();
  readonly control = input.required<FormControl<string>>();
  readonly autocomplete = input<'current-password' | 'new-password'>('current-password');
  readonly invalid = input(false);
  readonly describedBy = input<string | null>(null);

  protected readonly visible = signal(false);
  protected readonly inputClass = INPUT_CLASS;
  protected readonly text = fr.actions;
}
