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
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { fr } from '../../../i18n/fr';
import {
  LINK_CLASS,
  PRIMARY_BUTTON_CLASS,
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
import { authPasswordResetConfirm } from '../../api/functions';
import { applyServerErrors } from '../../forms/apply-server-errors';
import { asApiError } from '../../http/api-error';
import { silentErrors } from '../../http/http-context';
import { NotificationService } from '../../notifications/notification.service';
import { LOGIN_URL } from '../auth.service';
import { AuthCard } from './auth-card';
import { PASSWORD_MIN_LENGTH, passwordsMatch } from './password-match';

type Field = 'new_password' | 'confirm';

/**
 * EF-06: the page the e-mailed link opens (`/reinitialiser-mot-de-passe?uid=…&token=…`).
 * An invalid, expired or used link offers to ask for a new one.
 */
@Component({
  selector: 'mc-reset-password-page',
  imports: [ReactiveFormsModule, RouterLink, AuthCard, FormField, PasswordInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-auth-card [heading]="text.heading" [intro]="invalidLink() ? null : text.intro">
      @if (invalidLink()) {
        <p
          role="alert"
          data-testid="invalid-link"
          class="rounded-control bg-danger/10 px-3 py-2 text-sm font-medium text-danger"
        >
          {{ text.invalidLink }}
        </p>
        <p class="mt-4 text-center">
          <a routerLink="/mot-de-passe-oublie" [class]="linkClass">{{ text.askNewLink }}</a>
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
          <mc-form-field
            fieldId="reset-new"
            [label]="text.newPassword"
            [hint]="policy"
            [error]="error('new_password')"
          >
            <mc-password-input
              inputId="reset-new"
              autocomplete="new-password"
              [control]="form.controls.new_password"
              [invalid]="!!error('new_password')"
              [describedBy]="describedBy('reset-new', true, error('new_password'))"
            />
          </mc-form-field>
          <mc-form-field fieldId="reset-confirm" [label]="text.confirm" [error]="error('confirm')">
            <mc-password-input
              inputId="reset-confirm"
              autocomplete="new-password"
              [control]="form.controls.confirm"
              [invalid]="!!error('confirm')"
              [describedBy]="describedBy('reset-confirm', false, error('confirm'))"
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
export class ResetPasswordPage {
  protected readonly text = fr.pages.resetPassword;
  protected readonly policy = fr.validation.passwordPolicy;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly linkClass = LINK_CLASS;
  protected readonly describedBy = describedBy;

  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly injector = inject(Injector);
  private readonly params = inject(ActivatedRoute).snapshot.queryParamMap;
  private readonly uid = this.params.get('uid') ?? '';
  private readonly token = this.params.get('token') ?? '';

  protected readonly form = inject(FormBuilder).nonNullable.group(
    {
      new_password: ['', [Validators.required, Validators.minLength(PASSWORD_MIN_LENGTH)]],
      confirm: ['', [Validators.required]],
    },
    { validators: passwordsMatch('new_password', 'confirm') },
  );
  protected readonly pending = signal(false);
  protected readonly invalidLink = signal(this.uid === '' || this.token === '');
  protected readonly formError = signal<string | null>(null);

  protected error(name: Field): string | null {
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
    try {
      await this.api.invoke(
        authPasswordResetConfirm,
        {
          body: {
            uid: this.uid,
            token: this.token,
            new_password: this.form.controls.new_password.value,
          },
        },
        silentErrors(),
      );
      this.notifications.success(this.text.success);
      await this.router.navigateByUrl(LOGIN_URL, { replaceUrl: true });
    } catch (error) {
      const apiError = asApiError(error);
      if (apiError.code === 'invalid_reset_token') {
        this.invalidLink.set(true);
        return;
      }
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
