import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  Injector,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';

import { fr } from '../../../i18n/fr';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../../ui/buttons/button-classes';
import {
  FormField,
  controlError,
  describedBy,
  focusFirstInvalid,
} from '../../../ui/forms/form-field';
import { PasswordInput } from '../../../ui/forms/password-input';
import { Api } from '../../api/api';
import { authChangePassword } from '../../api/functions';
import { applyServerErrors } from '../../forms/apply-server-errors';
import { asApiError } from '../../http/api-error';
import { silentErrors } from '../../http/http-context';
import { NotificationService } from '../../notifications/notification.service';
import { AuthService } from '../auth.service';
import { AuthCard } from './auth-card';
import { PASSWORD_MIN_LENGTH, passwordsMatch } from './password-match';

type Field = 'current_password' | 'new_password' | 'confirm';

/**
 * D-19: while `must_change_password` is true, this page is the only way forward (every
 * other API call answers 403). Also usable for a voluntary change.
 */
@Component({
  selector: 'mc-change-password-page',
  imports: [ReactiveFormsModule, AuthCard, FormField, PasswordInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-auth-card [heading]="text.heading" [intro]="intro()">
      @if (formError()) {
        <p
          role="alert"
          class="mb-4 rounded-control bg-danger/10 px-3 py-2 text-sm font-medium text-danger"
        >
          {{ formError() }}
        </p>
      }
      <form [formGroup]="form" (ngSubmit)="submit()" novalidate class="space-y-4">
        <input
          type="email"
          class="sr-only"
          tabindex="-1"
          aria-hidden="true"
          autocomplete="username"
          [value]="email()"
          readonly
        />
        <mc-form-field
          fieldId="change-current"
          [label]="text.current"
          [error]="error('current_password')"
        >
          <mc-password-input
            inputId="change-current"
            autocomplete="current-password"
            [control]="form.controls.current_password"
            [invalid]="!!error('current_password')"
            [describedBy]="describedBy('change-current', false, error('current_password'))"
          />
        </mc-form-field>
        <mc-form-field
          fieldId="change-new"
          [label]="text.newPassword"
          [hint]="policy"
          [error]="error('new_password')"
        >
          <mc-password-input
            inputId="change-new"
            autocomplete="new-password"
            [control]="form.controls.new_password"
            [invalid]="!!error('new_password')"
            [describedBy]="describedBy('change-new', true, error('new_password'))"
          />
        </mc-form-field>
        <mc-form-field fieldId="change-confirm" [label]="text.confirm" [error]="error('confirm')">
          <mc-password-input
            inputId="change-confirm"
            autocomplete="new-password"
            [control]="form.controls.confirm"
            [invalid]="!!error('confirm')"
            [describedBy]="describedBy('change-confirm', false, error('confirm'))"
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
      <button
        type="button"
        [class]="secondaryClass + ' mt-3 w-full'"
        [disabled]="pending()"
        (click)="logout()"
      >
        {{ text.logout }}
      </button>
    </mc-auth-card>
  `,
})
export class ChangePasswordPage {
  protected readonly text = fr.pages.changePassword;
  protected readonly policy = fr.validation.passwordPolicy;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly describedBy = describedBy;

  private readonly api = inject(Api);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly injector = inject(Injector);

  protected readonly email = computed(() => this.auth.user()?.email ?? '');
  protected readonly intro = computed(() =>
    this.auth.user()?.must_change_password ? this.text.forcedIntro : this.text.intro,
  );
  protected readonly form = inject(FormBuilder).nonNullable.group(
    {
      current_password: ['', [Validators.required]],
      new_password: ['', [Validators.required, Validators.minLength(PASSWORD_MIN_LENGTH)]],
      confirm: ['', [Validators.required]],
    },
    { validators: passwordsMatch('new_password', 'confirm') },
  );
  protected readonly pending = signal(false);
  protected readonly formError = signal<string | null>(null);

  protected error(name: Field): string | null {
    return controlError(this.form.controls[name]);
  }

  protected logout(): Promise<void> {
    return this.auth.logout();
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
    const { current_password, new_password } = this.form.getRawValue();
    try {
      await this.api.invoke(
        authChangePassword,
        { body: { current_password, new_password } },
        silentErrors(),
      );
      this.auth.passwordChanged();
      this.notifications.success(this.text.success);
      await this.router.navigateByUrl('/', { replaceUrl: true });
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
