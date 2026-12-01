import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  Injector,
  inject,
  signal,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { fr } from '../../../i18n/fr';
import {
  LINK_CLASS,
  PRIMARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../../ui/buttons/button-classes';
import {
  FormField,
  INPUT_CLASS,
  controlError,
  describedBy,
  focusFirstInvalid,
} from '../../../ui/forms/form-field';
import { Api } from '../../api/api';
import { authPasswordReset } from '../../api/functions';
import { applyServerErrors } from '../../forms/apply-server-errors';
import { asApiError } from '../../http/api-error';
import { silentErrors } from '../../http/http-context';
import { AuthCard } from './auth-card';

/**
 * EF-06: asks for a reset link. The answer is the same whether the e-mail exists or not,
 * so the page never tells who has an account.
 */
@Component({
  selector: 'mc-forgot-password-page',
  imports: [ReactiveFormsModule, RouterLink, AuthCard, FormField],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-auth-card [heading]="text.heading" [intro]="sent() ? null : text.intro">
      @if (sent()) {
        <p role="status" class="rounded-control bg-success/10 px-3 py-2 text-sm text-text">
          {{ text.sent }}
        </p>
      } @else {
        @if (formError()) {
          <p
            role="alert"
            class="mb-4 rounded-control bg-danger/10 px-3 py-2 text-sm font-medium text-danger"
          >
            {{ formError() }}
          </p>
        }
        <form [formGroup]="form" (ngSubmit)="submit()" novalidate class="space-y-4">
          <mc-form-field fieldId="forgot-email" [label]="text.email" [error]="error()">
            <input
              id="forgot-email"
              type="email"
              formControlName="email"
              autocomplete="username"
              inputmode="email"
              [class]="inputClass"
              [attr.aria-invalid]="error() ? true : null"
              [attr.aria-describedby]="describedBy('forgot-email', false, error())"
            />
          </mc-form-field>
          <button type="submit" [class]="primaryClass + ' w-full'" [disabled]="pending()">
            @if (pending()) {
              <span [class]="spinnerClass" aria-hidden="true"></span>
              {{ text.pending }}
            } @else {
              {{ text.submit }}
            }
          </button>
        </form>
      }
      <p class="mt-4 text-center">
        <a routerLink="/login" [class]="linkClass">{{ text.backToLogin }}</a>
      </p>
    </mc-auth-card>
  `,
})
export class ForgotPasswordPage {
  protected readonly text = fr.pages.forgotPassword;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly linkClass = LINK_CLASS;
  protected readonly describedBy = describedBy;

  private readonly api = inject(Api);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly injector = inject(Injector);

  protected readonly form = inject(FormBuilder).nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
  });
  protected readonly pending = signal(false);
  protected readonly sent = signal(false);
  protected readonly formError = signal<string | null>(null);

  protected error(): string | null {
    return controlError(this.form.controls.email);
  }

  protected async submit(): Promise<void> {
    if (this.pending()) return;
    this.formError.set(null);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.cdr.markForCheck();
      focusFirstInvalid(this.host.nativeElement, this.injector);
      return;
    }
    this.pending.set(true);
    try {
      await this.api.invoke(authPasswordReset, { body: this.form.getRawValue() }, silentErrors());
      this.sent.set(true);
    } catch (error) {
      const apiError = asApiError(error);
      const unmatched = apiError.status === 400 ? applyServerErrors(this.form, apiError) : [];
      const fieldOnly = apiError.status === 400 && unmatched.length === 0;
      this.formError.set(fieldOnly ? null : (unmatched[0] ?? apiError.message));
      this.cdr.markForCheck();
      if (fieldOnly) focusFirstInvalid(this.host.nativeElement, this.injector);
    } finally {
      this.pending.set(false);
    }
  }
}
