import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';

import { Api, invoicesPaymentsCreate } from '../../core/api';
import { Invoice } from '../../core/api/models/invoice';
import { PaymentModeEnum } from '../../core/api/models/payment-mode-enum';
import { applyServerErrors } from '../../core/forms/apply-server-errors';
import { asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../ui/buttons/button-classes';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import { formatMoney } from '../../ui/format/format';
import {
  FormField,
  INPUT_CLASS,
  controlError,
  describedBy,
  focusFirstInvalid,
} from '../../ui/forms/form-field';
import { todayIso } from '../patients/patients.model';
import {
  PAYMENT_MODES,
  amountValidator,
  modeLabel,
  notFutureValidator,
  toApiMoney,
  toInputMoney,
} from './billing.model';

const text = fr.pages.billing.paymentDialog;

type Field = 'amount' | 'mode' | 'paid_on' | 'reference';

/**
 * « Enregistrer un paiement » (EF-48, RG-23): amount (the rest to pay by default, > 0 and
 * ≤ the rest), mode, date (today by default, never in the future) and reference. Opens when
 * `invoice` is set; emits the updated invoice (its status recomputed by the server, RG-24).
 */
@Component({
  selector: 'mc-payment-dialog',
  imports: [FormField, ModalDialog, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-modal-dialog
      [open]="invoice() !== null"
      [heading]="heading()"
      [dismissible]="!pending()"
      (dismissed)="close()"
    >
      <form
        body
        novalidate
        data-testid="payment-form"
        class="flex flex-col gap-4"
        [formGroup]="form"
        (submit)="$event.preventDefault(); submit()"
      >
        <p class="text-sm font-semibold text-text" data-testid="payment-remaining">
          {{ remainingLine() }}
        </p>
        <mc-form-field
          fieldId="payment-amount"
          [label]="text.amount"
          [hint]="text.amountHint"
          [error]="error('amount')"
        >
          <input
            id="payment-amount"
            type="text"
            inputmode="decimal"
            autocomplete="off"
            data-testid="payment-amount"
            formControlName="amount"
            [class]="inputClass"
            [attr.aria-invalid]="!!error('amount')"
            [attr.aria-describedby]="describedBy('payment-amount', true, error('amount'))"
          />
        </mc-form-field>
        <mc-form-field fieldId="payment-mode" [label]="text.mode" [error]="error('mode')">
          <select
            id="payment-mode"
            data-testid="payment-mode"
            formControlName="mode"
            [class]="inputClass"
            [attr.aria-invalid]="!!error('mode')"
            [attr.aria-describedby]="describedBy('payment-mode', false, error('mode'))"
          >
            @for (mode of modes; track mode) {
              <option [value]="mode">{{ modeLabel(mode) }}</option>
            }
          </select>
        </mc-form-field>
        <mc-form-field fieldId="payment-date" [label]="text.date" [error]="error('paid_on')">
          <input
            id="payment-date"
            type="date"
            data-testid="payment-date"
            formControlName="paid_on"
            [attr.max]="today"
            [class]="inputClass"
            [attr.aria-invalid]="!!error('paid_on')"
            [attr.aria-describedby]="describedBy('payment-date', false, error('paid_on'))"
          />
        </mc-form-field>
        <mc-form-field
          fieldId="payment-reference"
          [label]="text.reference"
          [hint]="text.referenceHint"
          [error]="error('reference')"
        >
          <input
            id="payment-reference"
            type="text"
            maxlength="60"
            autocomplete="off"
            data-testid="payment-reference"
            formControlName="reference"
            [class]="inputClass"
            [attr.aria-invalid]="!!error('reference')"
            [attr.aria-describedby]="describedBy('payment-reference', true, error('reference'))"
          />
        </mc-form-field>
        @if (formError(); as message) {
          <p role="alert" class="text-sm font-medium text-danger" data-testid="payment-error">
            {{ message }}
          </p>
        }
        <div class="flex flex-wrap justify-end gap-2">
          <button type="button" [class]="secondaryClass" [disabled]="pending()" (click)="close()">
            {{ actions.cancel }}
          </button>
          <button
            type="submit"
            data-testid="payment-submit"
            [class]="primaryClass"
            [disabled]="pending()"
          >
            @if (pending()) {
              <span [class]="spinnerClass" aria-hidden="true"></span>{{ actions.pending }}
            } @else {
              {{ text.submit }}
            }
          </button>
        </div>
      </form>
    </mc-modal-dialog>
  `,
})
export class PaymentDialog {
  /** The issued invoice to pay; `null` = closed. */
  readonly invoice = input<Invoice | null>(null);
  readonly paid = output<Invoice>();
  readonly closed = output();

  protected readonly text = text;
  protected readonly actions = fr.pages.billing.actions;
  protected readonly modes = PAYMENT_MODES;
  protected readonly modeLabel = modeLabel;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly today = todayIso();

  private readonly api = inject(Api);
  private readonly notifications = inject(NotificationService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly pending = signal(false);
  protected readonly formError = signal<string | null>(null);
  protected readonly heading = signal('');
  protected readonly remainingLine = signal('');

  protected readonly form = inject(FormBuilder).nonNullable.group({
    amount: [
      '',
      [
        Validators.required,
        amountValidator(
          () => this.invoice()?.remaining ?? null,
          { format: text.amountError, zero: text.amountZero, tooHigh: text.amountTooHigh },
          formatMoney,
        ),
      ],
    ],
    mode: ['cash' as PaymentModeEnum, Validators.required],
    paid_on: ['', [Validators.required, notFutureValidator(text.dateFuture)]],
    reference: ['', Validators.maxLength(60)],
  });

  constructor() {
    effect(() => {
      const invoice = this.invoice();
      if (!invoice) return;
      untracked(() => {
        this.heading.set(text.heading(invoice.number ?? ''));
        this.remainingLine.set(text.remaining(formatMoney(invoice.remaining)));
        this.formError.set(null);
        this.form.reset({
          amount: toInputMoney(invoice.remaining),
          mode: 'cash',
          paid_on: todayIso(),
          reference: '',
        });
      });
    });
  }

  protected error(field: Field): string | null {
    return controlError(this.form.controls[field]);
  }

  protected close(): void {
    if (!this.pending()) this.closed.emit();
  }

  protected async submit(): Promise<void> {
    const invoice = this.invoice();
    if (!invoice || this.pending()) return;
    this.formError.set(null);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      focusFirstInvalid(this.host.nativeElement, this.injector);
      return;
    }
    const value = this.form.getRawValue();
    const amount = toApiMoney(value.amount);
    this.pending.set(true);
    try {
      const updated = await this.api.invoke(
        invoicesPaymentsCreate,
        {
          id: invoice.id,
          body: {
            amount,
            mode: value.mode,
            paid_on: value.paid_on,
            reference: value.reference.trim(),
          },
        },
        silentErrors(),
      );
      this.notifications.success(text.done(formatMoney(amount), invoice.number ?? ''));
      this.paid.emit(updated);
    } catch (error: unknown) {
      const apiError = asApiError(error);
      if (apiError.status === 401) return;
      // 400 overpayment / future_date (RG-23) under their field, 409 in the banner.
      const unmatched = apiError.status === 400 ? applyServerErrors(this.form, apiError) : [];
      const matched = apiError.status === 400 && Object.keys(apiError.fields).length > 0;
      this.formError.set(
        unmatched.length > 0 ? unmatched.join(' ') : matched ? null : apiError.message,
      );
      this.form.markAllAsTouched();
      focusFirstInvalid(this.host.nativeElement, this.injector);
    } finally {
      this.pending.set(false);
    }
  }
}
