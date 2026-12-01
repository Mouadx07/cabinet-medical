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
import { Router, RouterLink } from '@angular/router';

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
import { PasswordInput } from '../../../ui/forms/password-input';
import { applyServerErrors } from '../../forms/apply-server-errors';
import { ServiceStatusService } from '../../health/service-status.service';
import { asApiError } from '../../http/api-error';
import { AuthService, CHANGE_PASSWORD_URL } from '../auth.service';
import { AuthCard } from './auth-card';

/**
 * EF-01: valid credentials → the launcher (D-01), or the forced change page (D-19).
 * EF-02: the API answers the same message for every failure; it is shown as is.
 * ENF-29: the backend is checked on arrival so nobody types into a dead form.
 */
@Component({
  selector: 'mc-login-page',
  imports: [ReactiveFormsModule, RouterLink, AuthCard, FormField, PasswordInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-auth-card [heading]="text.heading" [intro]="text.intro">
      @if (serviceStatus.status() === 'down') {
        <p role="alert" class="mb-4 rounded-control bg-danger/10 px-3 py-2 text-sm text-text">
          {{ text.serviceDown }}
        </p>
      }
      @if (formError()) {
        <p
          role="alert"
          data-testid="form-error"
          class="mb-4 rounded-control bg-danger/10 px-3 py-2 text-sm font-medium text-danger"
        >
          {{ formError() }}
        </p>
      }
      <form [formGroup]="form" (ngSubmit)="submit()" novalidate class="space-y-4">
        <mc-form-field fieldId="login-email" [label]="text.email" [error]="error('email')">
          <input
            id="login-email"
            type="email"
            formControlName="email"
            autocomplete="username"
            inputmode="email"
            [class]="inputClass"
            [attr.aria-invalid]="error('email') ? true : null"
            [attr.aria-describedby]="describedBy('login-email', false, error('email'))"
          />
        </mc-form-field>
        <mc-form-field fieldId="login-password" [label]="text.password" [error]="error('password')">
          <mc-password-input
            inputId="login-password"
            autocomplete="current-password"
            [control]="form.controls.password"
            [invalid]="!!error('password')"
            [describedBy]="describedBy('login-password', false, error('password'))"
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
      <p class="mt-4 text-center">
        <a routerLink="/mot-de-passe-oublie" [class]="linkClass">{{ text.forgot }}</a>
      </p>
    </mc-auth-card>
  `,
})
export class LoginPage {
  protected readonly text = fr.pages.login;
  protected readonly serviceStatus = inject(ServiceStatusService);
  protected readonly inputClass = INPUT_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly linkClass = LINK_CLASS;
  protected readonly describedBy = describedBy;

  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly injector = inject(Injector);

  protected readonly form = inject(FormBuilder).nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
  });
  protected readonly pending = signal(false);
  protected readonly formError = signal<string | null>(null);

  constructor() {
    void this.serviceStatus.refresh();
  }

  protected error(name: 'email' | 'password'): string | null {
    return controlError(this.form.controls[name]);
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
    const { email, password } = this.form.getRawValue();
    try {
      const user = await this.auth.login(email, password);
      await this.router.navigateByUrl(user.must_change_password ? CHANGE_PASSWORD_URL : '/');
    } catch (error) {
      const apiError = asApiError(error);
      const unmatched = apiError.status === 400 ? applyServerErrors(this.form, apiError) : [];
      const hasFieldErrors = apiError.status === 400 && unmatched.length === 0;
      this.formError.set(hasFieldErrors ? null : (unmatched[0] ?? apiError.message));
      if (apiError.status === 401) this.form.controls.password.reset('');
      this.cdr.markForCheck();
      if (hasFieldErrors) focusFirstInvalid(this.host.nativeElement, this.injector);
    } finally {
      this.pending.set(false);
    }
  }
}
