import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { startWith } from 'rxjs';

import { Api, invoicesCreditNotesCreate } from '../../core/api';
import { Invoice } from '../../core/api/models/invoice';
import { PaymentModeEnum } from '../../core/api/models/payment-mode-enum';
import { applyServerErrors } from '../../core/forms/apply-server-errors';
import { asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import {
  DANGER_BUTTON_CLASS,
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
import {
  PAYMENT_MODES,
  amountValidator,
  creditable,
  modeLabel,
  refundDue,
  toApiMoney,
  toCents,
  toInputMoney,
} from './billing.model';

const text = fr.pages.billing.creditDialog;

type Scope = 'full' | 'partial';
type Field = 'amount' | 'reason' | 'refund_mode';

/**
 * « Émettre un avoir » (EF-49, RG-25), two steps. 1: all of what can still be credited, or a
 * part of it, and the reason (required). 2: recap; when the patient already paid more than
 * the new total, the refund of the excess is recorded with the credit note and its mode is
 * required. Emits the updated invoice (« Annulée » after a full credit note, RG-24).
 */
@Component({
  selector: 'mc-credit-note-wizard',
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
        data-testid="credit-form"
        class="flex flex-col gap-4"
        [formGroup]="form"
        (submit)="$event.preventDefault(); step() === 1 ? next() : submit()"
      >
        <p class="text-12 font-medium text-text-muted" data-testid="credit-step">
          {{ text.stepLabel(step()) }}
        </p>
        @if (step() === 1) {
          <p class="text-sm font-semibold text-text">{{ availableLine() }}</p>
          <fieldset class="flex flex-col gap-2">
            <legend class="mb-1 text-13 font-semibold text-text">{{ text.scope }}</legend>
            @for (option of scopes; track option.value) {
              <label class="flex items-center gap-2 text-sm text-text">
                <input
                  type="radio"
                  formControlName="scope"
                  [value]="option.value"
                  [attr.data-testid]="'credit-scope-' + option.value"
                />
                {{ option.label }}
              </label>
            }
          </fieldset>
          @if (scope() === 'partial') {
            <mc-form-field fieldId="credit-amount" [label]="text.amount" [error]="error('amount')">
              <input
                id="credit-amount"
                type="text"
                inputmode="decimal"
                autocomplete="off"
                data-testid="credit-amount"
                formControlName="amount"
                [class]="inputClass"
                [attr.aria-invalid]="!!error('amount')"
                [attr.aria-describedby]="describedBy('credit-amount', false, error('amount'))"
              />
            </mc-form-field>
          }
          <mc-form-field
            fieldId="credit-reason"
            [label]="text.reason"
            [hint]="text.reasonHint"
            [error]="error('reason')"
          >
            <textarea
              id="credit-reason"
              rows="3"
              maxlength="500"
              data-testid="credit-reason"
              formControlName="reason"
              [class]="inputClass + ' h-auto py-2'"
              [attr.aria-invalid]="!!error('reason')"
              [attr.aria-describedby]="describedBy('credit-reason', true, error('reason'))"
            ></textarea>
          </mc-form-field>
        } @else {
          <p class="text-sm text-text" data-testid="credit-recap">{{ recap() }}</p>
          @if (cancels()) {
            <p class="text-sm font-semibold text-danger">{{ text.cancels }}</p>
          }
          @if (refund() !== null) {
            <p class="text-sm font-medium text-warning" data-testid="credit-refund">
              {{ refundLine() }}
            </p>
            <mc-form-field
              fieldId="credit-refund-mode"
              [label]="text.refundMode"
              [error]="error('refund_mode')"
            >
              <select
                id="credit-refund-mode"
                data-testid="credit-refund-mode"
                formControlName="refund_mode"
                [class]="inputClass"
                [attr.aria-invalid]="!!error('refund_mode')"
                [attr.aria-describedby]="
                  describedBy('credit-refund-mode', false, error('refund_mode'))
                "
              >
                <option value="">{{ text.chooseMode }}</option>
                @for (mode of modes; track mode) {
                  <option [value]="mode">{{ modeLabel(mode) }}</option>
                }
              </select>
            </mc-form-field>
          }
        }
        @if (formError(); as message) {
          <p role="alert" class="text-sm font-medium text-danger" data-testid="credit-error">
            {{ message }}
          </p>
        }
        <div class="flex flex-wrap justify-end gap-2">
          @if (step() === 1) {
            <button type="button" [class]="secondaryClass" (click)="close()">
              {{ actions.cancel }}
            </button>
            <button type="submit" data-testid="credit-next" [class]="primaryClass">
              {{ text.next }}
            </button>
          } @else {
            <button
              type="button"
              data-testid="credit-back"
              [class]="secondaryClass"
              [disabled]="pending()"
              (click)="back()"
            >
              {{ text.back }}
            </button>
            <button
              type="submit"
              data-testid="credit-submit"
              [class]="dangerClass"
              [disabled]="pending()"
            >
              @if (pending()) {
                <span [class]="spinnerClass" aria-hidden="true"></span>{{ actions.pending }}
              } @else {
                {{ text.submit }}
              }
            </button>
          }
        </div>
      </form>
    </mc-modal-dialog>
  `,
})
export class CreditNoteWizard {
  /** The issued invoice to credit; `null` = closed. */
  readonly invoice = input<Invoice | null>(null);
  readonly credited = output<Invoice>();
  readonly closed = output();

  protected readonly text = text;
  protected readonly actions = fr.pages.billing.actions;
  protected readonly modes = PAYMENT_MODES;
  protected readonly modeLabel = modeLabel;
  protected readonly scopes: readonly { value: Scope; label: string }[] = [
    { value: 'full', label: text.full },
    { value: 'partial', label: text.partial },
  ];
  protected readonly inputClass = INPUT_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly describedBy = describedBy;

  private readonly api = inject(Api);
  private readonly notifications = inject(NotificationService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly step = signal<1 | 2>(1);
  protected readonly pending = signal(false);
  protected readonly formError = signal<string | null>(null);

  protected readonly form = inject(FormBuilder).nonNullable.group({
    scope: ['full' as Scope],
    amount: [
      '',
      [
        Validators.required,
        amountValidator(
          () => {
            const invoice = this.invoice();
            return invoice ? creditable(invoice) : null;
          },
          { format: text.amountError, zero: text.amountZero, tooHigh: text.amountTooHigh },
          formatMoney,
        ),
      ],
    ],
    reason: ['', [Validators.required, Validators.maxLength(500)]],
    refund_mode: ['' as PaymentModeEnum | ''],
  });

  protected readonly scope = toSignal(
    this.form.controls.scope.valueChanges.pipe(startWith(this.form.controls.scope.value)),
    { initialValue: 'full' as Scope },
  );

  protected readonly heading = computed(() => text.heading(this.invoice()?.number ?? ''));
  protected readonly availableLine = computed(() => {
    const invoice = this.invoice();
    return invoice ? text.available(formatMoney(creditable(invoice))) : '';
  });
  /** Amount of the credit note, set when step 1 is validated. */
  private readonly amount = signal('0.00');
  protected readonly recap = computed(() =>
    text.recap(formatMoney(this.amount()), this.invoice()?.number ?? ''),
  );
  protected readonly cancels = computed(() => {
    const invoice = this.invoice();
    return !!invoice && toCents(this.amount()) === toCents(creditable(invoice));
  });
  /** RG-25: the excess paid, or null when nothing is refunded. */
  protected readonly refund = computed(() => {
    const invoice = this.invoice();
    if (!invoice) return null;
    const due = refundDue(invoice, this.amount());
    return toCents(due) ? due : null;
  });
  protected readonly refundLine = computed(() => {
    const refund = this.refund();
    return refund ? text.refundNeeded(formatMoney(refund)) : '';
  });

  constructor() {
    effect(() => {
      const invoice = this.invoice();
      if (!invoice) return;
      untracked(() => {
        this.step.set(1);
        this.formError.set(null);
        this.amount.set('0.00');
        this.form.reset({
          scope: 'full',
          amount: toInputMoney(creditable(invoice)),
          reason: '',
          refund_mode: '',
        });
      });
    });
    // Only the partial scope types an amount; the full scope credits all that is left.
    effect(() => {
      const partial = this.scope() === 'partial';
      const control = this.form.controls.amount;
      untracked(() => {
        if (partial) {
          control.enable({ emitEvent: false });
        } else {
          const invoice = this.invoice();
          control.setValue(invoice ? toInputMoney(creditable(invoice)) : '', { emitEvent: false });
          control.disable({ emitEvent: false });
        }
      });
    });
  }

  protected error(field: Field): string | null {
    return controlError(this.form.controls[field]);
  }

  protected close(): void {
    if (!this.pending()) this.closed.emit();
  }

  protected next(): void {
    const { amount, reason } = this.form.controls;
    reason.setValue(reason.value.trim());
    if (amount.invalid || reason.invalid) {
      amount.markAsTouched();
      reason.markAsTouched();
      focusFirstInvalid(this.host.nativeElement, this.injector);
      return;
    }
    this.amount.set(toApiMoney(amount.value));
    this.formError.set(null);
    this.step.set(2);
  }

  protected back(): void {
    this.formError.set(null);
    this.step.set(1);
  }

  protected async submit(): Promise<void> {
    const invoice = this.invoice();
    if (!invoice || this.pending()) return;
    const refundMode = this.form.controls.refund_mode;
    this.formError.set(null);
    if (this.refund() !== null && !refundMode.value) {
      refundMode.setErrors({ refundMode: text.refundModeRequired });
      refundMode.markAsTouched();
      focusFirstInvalid(this.host.nativeElement, this.injector);
      return;
    }
    const amount = this.amount();
    this.pending.set(true);
    try {
      const updated = await this.api.invoke(
        invoicesCreditNotesCreate,
        {
          id: invoice.id,
          body: {
            amount,
            reason: this.form.controls.reason.value,
            refund_mode: this.refund() !== null ? (refundMode.value as PaymentModeEnum) : null,
          },
        },
        silentErrors(),
      );
      this.notifications.success(text.done(formatMoney(amount), invoice.number ?? ''));
      this.credited.emit(updated);
    } catch (error: unknown) {
      const apiError = asApiError(error);
      if (apiError.status === 401) return;
      // amount / reason errors belong to step 1: go back to show them under their field.
      const unmatched = apiError.status === 400 ? applyServerErrors(this.form, apiError) : [];
      const fields = Object.keys(apiError.fields);
      if (fields.includes('amount') || fields.includes('reason')) this.step.set(1);
      this.form.markAllAsTouched();
      this.formError.set(
        unmatched.length > 0 ? unmatched.join(' ') : fields.length > 0 ? null : apiError.message,
      );
      focusFirstInvalid(this.host.nativeElement, this.injector);
    } finally {
      this.pending.set(false);
    }
  }
}
