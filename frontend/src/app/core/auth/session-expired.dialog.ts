import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  Injector,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';

import { fr } from '../../i18n/fr';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../ui/buttons/button-classes';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import {
  FormField,
  INPUT_CLASS,
  controlError,
  describedBy,
  focusFirstInvalid,
} from '../../ui/forms/form-field';
import { PasswordInput } from '../../ui/forms/password-input';
import { asApiError } from '../http/api-error';
import { AuthService } from './auth.service';

/**
 * Cahier §9.4 "fenêtre de reconnexion qui conserve la saisie": the session ended (30 min
 * of inactivity, 12 h maximum, refresh refused) while a page was open. The page stays
 * alive behind an opaque, inert layer, so the form keeps what the user typed and nothing
 * stays readable on an unattended screen. Re-login is limited to the same account; any
 * request that got a 401 meanwhile is retried after it (auth interceptor).
 */
@Component({
  selector: 'mc-session-expired-dialog',
  imports: [ReactiveFormsModule, ModalDialog, FormField, PasswordInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-modal-dialog [open]="open()" [heading]="text.heading" [opaque]="true">
      <p body>{{ text.body }}</p>
      @if (formError()) {
        <p
          role="alert"
          class="mb-4 rounded-control bg-danger/10 px-3 py-2 text-sm font-medium text-danger"
        >
          {{ formError() }}
        </p>
      }
      <form [formGroup]="form" (ngSubmit)="submit()" novalidate class="space-y-4">
        <mc-form-field fieldId="reauth-email" [label]="text.email">
          <input
            id="reauth-email"
            type="email"
            autocomplete="username"
            [class]="inputClass"
            [value]="email()"
            readonly
          />
        </mc-form-field>
        <mc-form-field fieldId="reauth-password" [label]="text.password" [error]="error()">
          <mc-password-input
            inputId="reauth-password"
            autocomplete="current-password"
            [control]="form.controls.password"
            [invalid]="!!error()"
            [describedBy]="describedBy('reauth-password', false, error())"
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
        (click)="otherAccount()"
      >
        {{ text.otherAccount }}
      </button>
    </mc-modal-dialog>
  `,
})
export class SessionExpiredDialog {
  protected readonly text = fr.pages.sessionExpired;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly describedBy = describedBy;

  private readonly auth = inject(AuthService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly injector = inject(Injector);

  protected readonly open = computed(() => this.auth.status() === 'expired');
  protected readonly email = computed(() => this.auth.user()?.email ?? '');
  protected readonly form = inject(FormBuilder).nonNullable.group({
    password: ['', [Validators.required]],
  });
  protected readonly pending = signal(false);
  protected readonly formError = signal<string | null>(null);

  constructor() {
    // A fresh form each time the window opens: no password survives a re-login.
    effect(() => {
      if (this.open()) {
        this.form.reset();
        this.formError.set(null);
      }
    });
  }

  protected error(): string | null {
    return controlError(this.form.controls.password);
  }

  protected otherAccount(): void {
    this.auth.switchAccount();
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
      await this.auth.login(this.email(), this.form.controls.password.value);
    } catch (error) {
      this.formError.set(asApiError(error).message);
      this.form.controls.password.reset('');
      this.cdr.markForCheck();
    } finally {
      this.pending.set(false);
    }
  }
}
