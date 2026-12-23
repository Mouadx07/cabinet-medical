import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormArray,
  FormBuilder,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { LucidePlus, LucideTrash2 } from '@lucide/angular';
import { map, startWith } from 'rxjs';

import {
  Api,
  billingActsList,
  invoicesArchive,
  invoicesCreate,
  invoicesIssue,
  invoicesPartialUpdate,
  invoicesCareSheet,
  invoicesPdf,
  invoicesRetrieve,
  patientsList,
  patientsRetrieve,
  paymentsReceipt,
} from '../../core/api';
import { BillingAct } from '../../core/api/models/billing-act';
import { CreditNote } from '../../core/api/models/credit-note';
import { DiscountTypeEnum } from '../../core/api/models/discount-type-enum';
import { Invoice } from '../../core/api/models/invoice';
import { InvoiceLine } from '../../core/api/models/invoice-line';
import { Payment } from '../../core/api/models/payment';
import { canOpenApp } from '../../core/apps/app-registry';
import { AuthService } from '../../core/auth/auth.service';
import { asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import {
  DANGER_BUTTON_CLASS,
  LINK_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../ui/buttons/button-classes';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import { AutocompleteOption, Autocomplete } from '../../ui/forms/autocomplete';
import { FormField, INPUT_CLASS, controlError, describedBy } from '../../ui/forms/form-field';
import { FORM_COLUMNS_CLASS, FormView } from '../../ui/form-view/form-view';
import { StatusStepper } from '../../ui/form-view/status-stepper';
import { HasUnsavedChanges } from '../../ui/form-view/unsaved-changes.guard';
import { formatDate, formatMoney } from '../../ui/format/format';
import { ListView, RowActionEvent } from '../../ui/list-view/list-view';
import { ListColumn } from '../../ui/list-view/list-view.model';
import { patientName, patientUrl } from '../patients/patients.model';
import { PdfPreviewDialog, PdfRequest } from '../prescriptions/pdf-preview-dialog';
import { RecordBreadcrumb } from '../settings/record-breadcrumb';
import {
  BILLING_URL,
  MONEY_PATTERN,
  canIssueCreditNote,
  canManageBilling,
  creditable,
  draftPreview,
  invoiceName,
  invoicePatientName,
  invoiceUrl,
  modeLabel,
  statusSteps,
  toApiMoney,
  toCents,
  toInputMoney,
} from './billing.model';
import { AmoSimulationPanel } from './amo-simulation-panel';
import { CreditNoteWizard } from './credit-note-wizard';
import { PaymentDialog } from './payment-dialog';

const text = fr.pages.billing;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUANTITY = /^\d{1,2}$/;

type LineGroup = FormGroup<{ act: FormControl<string>; quantity: FormControl<string> }>;
type PendingAction = 'issue' | 'archive';

const quantityValidator = (control: AbstractControl): ValidationErrors | null => {
  const value = String(control.value ?? '').trim();
  return QUANTITY.test(value) && Number(value) >= 1 && Number(value) <= 99
    ? null
    : { quantity: text.form.quantityError };
};

const LINE_COLUMNS: readonly ListColumn<InvoiceLine>[] = [
  { key: 'act', label: text.form.act, value: (line) => `${line.act_code} — ${line.label}` },
  { key: 'quantity', label: text.form.quantity, type: 'number' },
  { key: 'unit_price', label: text.form.unitPrice, type: 'money' },
  { key: 'amount', label: text.form.amount, type: 'money' },
];

const PAYMENT_COLUMNS: readonly ListColumn<Payment>[] = [
  { key: 'paid_on', label: text.payments.date, type: 'date' },
  { key: 'amount', label: text.payments.amount, type: 'money' },
  { key: 'mode', label: text.payments.mode, value: (payment) => modeLabel(payment.mode) },
  { key: 'reference', label: text.payments.reference, muted: true },
  { key: 'received_by_name', label: text.payments.receivedBy },
];

function refundText(note: CreditNote): string {
  const refund = note.refund as { amount?: string; mode?: string } | null;
  return refund?.amount
    ? text.creditNotes.refundLine(formatMoney(refund.amount), modeLabel(refund.mode))
    : '';
}

const CREDIT_COLUMNS: readonly ListColumn<CreditNote>[] = [
  { key: 'number', label: text.creditNotes.number },
  { key: 'issued_at', label: text.creditNotes.date, type: 'date' },
  { key: 'amount', label: text.creditNotes.amount, type: 'money' },
  { key: 'reason', label: text.creditNotes.reason },
  { key: 'refund', label: text.creditNotes.refund, value: refundText },
];

/**
 * One invoice (EF-46 → EF-49). `/apps/billing/nouvelle` (optionally `?patient=` and
 * `?consultation=`) creates a draft; a draft is edited (lines act × quantity, discount in
 * MAD or %, totals previewed and recomputed by the server, RG-20), issued (number FAC, then
 * immutable, RG-21/RG-22) or archived (D-54). An issued invoice takes payments with their
 * PDF receipts (EF-48) and credit notes (EF-49) and prints as a PDF. The status bar shows
 * the computed status (RG-24). Buttons follow the matrix (§3.2): the Responsable reads and
 * issues credit notes only, the secretary manages but issues no credit note.
 */
@Component({
  selector: 'mc-invoice-form-page',
  imports: [
    AmoSimulationPanel,
    Autocomplete,
    CreditNoteWizard,
    FormField,
    FormView,
    ListView,
    LucidePlus,
    LucideTrash2,
    ModalDialog,
    PaymentDialog,
    PdfPreviewDialog,
    ReactiveFormsModule,
    RecordBreadcrumb,
    RouterLink,
    StatusStepper,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col gap-4 px-5 py-5' },
  template: `
    <mc-record-breadcrumb
      [appUrl]="listUrl"
      [appLabel]="appLabel"
      [listUrl]="listUrl"
      [listLabel]="text.menus.invoices"
      [current]="name()"
    />
    <mc-form-view
      [form]="form"
      [save]="save"
      [editable]="editable()"
      [recordName]="name()"
      [saveLabel]="isNew() ? text.form.create : text.form.save"
      [pendingLabel]="text.form.saving"
      [savedMessage]="savedMessage"
      [loading]="loading()"
      [error]="loadError()"
      [errorTitle]="text.loadErrorOne"
      (saved)="onSaved($event)"
      (reload)="load()"
      (retry)="load()"
    >
      @if (invoice(); as current) {
        <div formActions class="contents">
          @if (canIssue()) {
            <button
              type="button"
              data-testid="invoice-issue"
              [class]="secondaryClass"
              (click)="ask('issue')"
            >
              {{ text.actions.issue }}
            </button>
            <button
              type="button"
              data-testid="invoice-archive"
              [class]="secondaryClass"
              (click)="ask('archive')"
            >
              {{ text.actions.archive }}
            </button>
          }
          @if (canPay()) {
            <button
              type="button"
              data-testid="invoice-pay"
              [class]="primaryClass"
              (click)="paying.set(current)"
            >
              {{ text.actions.payment }}
            </button>
          }
          @if (canCredit()) {
            <button
              type="button"
              data-testid="invoice-credit"
              [class]="secondaryClass"
              (click)="crediting.set(current)"
            >
              {{ text.actions.creditNote }}
            </button>
          }
          @if (current.number) {
            <button
              type="button"
              data-testid="invoice-print"
              [class]="secondaryClass"
              (click)="print(current)"
            >
              {{ text.actions.print }}
            </button>
          }
        </div>
      }
      @if (invoice(); as current) {
        <mc-status-stepper
          formStatus
          [label]="text.form.statusLabel"
          [steps]="steps()"
          [value]="current.status"
        />
      }

      @if (banner(); as message) {
        <p
          role="status"
          data-testid="invoice-banner"
          class="rounded-control bg-surface-muted px-4 py-2.5 text-sm font-medium text-text-muted"
        >
          {{ message }}
        </p>
      }
      <h1 class="font-display text-24 font-extrabold tracking-tight" data-testid="invoice-heading">
        {{ name() }}
      </h1>

      <div [class]="columnsClass">
        @if (isNew()) {
          <mc-form-field
            fieldId="invoice-patient"
            [label]="text.form.patient"
            [hint]="text.form.patientHint"
            [error]="patientError()"
          >
            <mc-autocomplete
              inputId="invoice-patient"
              [control]="patientText"
              [search]="searchPatients"
              [listLabel]="text.form.patientList"
              [maxLength]="100"
              [invalid]="!!patientError()"
              [describedBy]="describedBy('invoice-patient', true, patientError())"
              (selected)="pickPatient($event)"
              (typed)="form.controls.patient.setValue('')"
            />
          </mc-form-field>
        } @else if (invoice(); as current) {
          <div class="flex flex-col gap-1">
            <span class="text-13 font-semibold text-text">{{ text.form.patient }}</span>
            @if (canOpenPatients()) {
              <a
                data-testid="invoice-patient"
                [class]="linkClass"
                [routerLink]="patientLink(current.patient.id)"
                >{{ patientLabel(current) }}</a
              >
            } @else {
              <!-- The Responsable bills but has no Patients app (D-10): no dead link. -->
              <span data-testid="invoice-patient" class="text-sm text-text">{{
                patientLabel(current)
              }}</span>
            }
          </div>
          @if (current.issued_at) {
            <p class="flex flex-col gap-1 text-sm text-text">
              <span class="text-13 font-semibold">{{ text.columns.issuedAt }}</span>
              <span data-testid="invoice-issued-at">{{ date(current.issued_at) }}</span>
            </p>
          }
        }
      </div>

      <section class="flex flex-col gap-3" [attr.aria-label]="text.form.linesLabel">
        <h2 class="text-15 font-bold text-text">{{ text.form.linesHeading }}</h2>
        @if (editable()) {
          @if (actsError()) {
            <p role="alert" class="text-sm font-medium text-danger" data-testid="acts-error">
              {{ text.form.actsError }}
            </p>
          }
          @if (lines.length === 0) {
            <p class="text-sm text-text-muted" data-testid="no-lines">{{ text.form.noLines }}</p>
          }
          @for (line of lines.controls; track line; let index = $index) {
            <fieldset
              data-testid="line"
              class="grid gap-x-4 gap-y-3 rounded-card border border-border px-4 py-3 md:grid-cols-6"
              [formGroup]="line"
            >
              <legend class="px-1 text-13 font-semibold text-text">
                {{ text.form.line(index + 1) }}
              </legend>
              <mc-form-field
                class="md:col-span-3"
                [fieldId]="'line-act-' + index"
                [label]="text.form.act"
                [error]="lineError(line, 'act')"
              >
                <select
                  [id]="'line-act-' + index"
                  data-testid="line-act"
                  formControlName="act"
                  [class]="inputClass"
                  [attr.aria-invalid]="!!lineError(line, 'act')"
                  [attr.aria-describedby]="
                    describedBy('line-act-' + index, false, lineError(line, 'act'))
                  "
                >
                  <option value="">{{ text.form.chooseAct }}</option>
                  @for (act of actOptions(); track act.id) {
                    <option [value]="act.id">{{ act.code }} — {{ act.label }}</option>
                  }
                </select>
              </mc-form-field>
              <mc-form-field
                [fieldId]="'line-quantity-' + index"
                [label]="text.form.quantity"
                [error]="lineError(line, 'quantity')"
              >
                <input
                  type="text"
                  inputmode="numeric"
                  maxlength="2"
                  autocomplete="off"
                  [id]="'line-quantity-' + index"
                  data-testid="line-quantity"
                  formControlName="quantity"
                  [class]="inputClass"
                  [attr.aria-invalid]="!!lineError(line, 'quantity')"
                  [attr.aria-describedby]="
                    describedBy('line-quantity-' + index, false, lineError(line, 'quantity'))
                  "
                />
              </mc-form-field>
              <p class="flex flex-col gap-1 text-sm">
                <span class="text-13 font-semibold text-text">{{ text.form.amount }}</span>
                <span class="tabular-nums text-text" data-testid="line-amount">{{
                  lineAmount(index)
                }}</span>
              </p>
              <div class="flex items-end md:justify-end">
                <button
                  type="button"
                  data-testid="line-remove"
                  [attr.aria-label]="text.form.removeLine(index + 1)"
                  [class]="secondaryClass"
                  (click)="removeLine(index)"
                >
                  <svg lucideTrash2 [size]="15" aria-hidden="true"></svg>{{ text.form.removeShort }}
                </button>
              </div>
            </fieldset>
          }
          <div>
            <button
              type="button"
              data-testid="line-add"
              [class]="secondaryClass"
              (click)="addLine()"
            >
              <svg lucidePlus [size]="15" aria-hidden="true"></svg>{{ text.form.addLine }}
            </button>
          </div>
          <div class="grid gap-x-4 gap-y-3 md:grid-cols-2">
            <mc-form-field fieldId="invoice-discount-type" [label]="text.form.discountType">
              <select
                id="invoice-discount-type"
                data-testid="discount-type"
                [formControl]="form.controls.discount_type"
                [class]="inputClass"
              >
                <option value="amount">{{ text.form.discountTypes.amount }}</option>
                <option value="percent">{{ text.form.discountTypes.percent }}</option>
              </select>
            </mc-form-field>
            <mc-form-field
              fieldId="invoice-discount-value"
              [label]="text.form.discountValue"
              [error]="discountError()"
            >
              <input
                id="invoice-discount-value"
                type="text"
                inputmode="decimal"
                autocomplete="off"
                data-testid="discount-value"
                [formControl]="form.controls.discount_value"
                [class]="inputClass"
                [attr.aria-invalid]="!!discountError()"
                [attr.aria-describedby]="
                  describedBy('invoice-discount-value', false, discountError())
                "
              />
            </mc-form-field>
          </div>
        } @else if (invoice(); as current) {
          <mc-list-view
            [caption]="text.form.linesLabel"
            [columns]="lineColumns"
            [rows]="current.lines"
            [rowId]="lineId"
            [rowLabel]="lineLabel"
            [emptyTitle]="text.form.noLines"
          />
        }
      </section>

      <dl
        class="ms-auto grid w-full max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm"
        data-testid="invoice-totals"
      >
        @for (row of totals(); track row.key) {
          <dt class="text-text-muted" [class.font-bold]="row.strong" [class.text-text]="row.strong">
            {{ row.label }}
          </dt>
          <dd
            class="text-end tabular-nums"
            [attr.data-testid]="'total-' + row.key"
            [class.font-bold]="row.strong"
            [class.text-danger]="row.danger"
          >
            {{ row.value }}
          </dd>
        }
      </dl>
      @if (editable()) {
        <p class="text-end text-12 text-text-muted">{{ text.form.previewNote }}</p>
      }

      @if (invoice(); as current) {
        @if (canSimulate()) {
          <mc-amo-simulation-panel
            [invoiceId]="current.id"
            [version]="current.version"
            [printable]="!!current.number && current.status !== 'cancelled'"
            (careSheet)="printCareSheet(current)"
          />
        }
      }

      @if (invoice(); as current) {
        @if (current.number) {
          <section class="flex flex-col gap-3" data-testid="payments">
            <h2 class="text-15 font-bold text-text">{{ text.payments.heading }}</h2>
            <mc-list-view
              [caption]="text.payments.caption"
              [columns]="paymentColumns"
              [rows]="current.payments"
              [rowId]="paymentId"
              [rowLabel]="paymentLabel"
              [rowActions]="paymentActions"
              [emptyTitle]="text.payments.empty"
              (rowAction)="onPaymentAction($event)"
            />
          </section>
          @if (current.credit_notes.length > 0) {
            <section class="flex flex-col gap-3" data-testid="credit-notes">
              <h2 class="text-15 font-bold text-text">{{ text.creditNotes.heading }}</h2>
              <mc-list-view
                [caption]="text.creditNotes.caption"
                [columns]="creditColumns"
                [rows]="current.credit_notes"
                [rowId]="creditId"
                [rowLabel]="creditLabel"
                [emptyTitle]="text.creditNotes.empty"
              />
            </section>
          }
        }
      }
    </mc-form-view>

    <mc-modal-dialog
      [open]="pendingAction() !== null"
      [heading]="dialog().heading"
      dialogRole="alertdialog"
      [dismissible]="!actionPending()"
      (dismissed)="closeDialog()"
    >
      <p body data-testid="action-body">{{ dialog().body }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          cdkFocusInitial
          data-testid="action-cancel"
          [class]="secondaryClass"
          [disabled]="actionPending()"
          (click)="closeDialog()"
        >
          {{ text.actions.cancel }}
        </button>
        <button
          type="button"
          data-testid="action-confirm"
          [class]="pendingAction() === 'archive' ? dangerClass : primaryClass"
          [disabled]="actionPending()"
          (click)="confirm()"
        >
          @if (actionPending()) {
            <span [class]="spinnerClass" aria-hidden="true"></span>{{ text.actions.pending }}
          } @else {
            {{ dialog().confirm }}
          }
        </button>
      </div>
    </mc-modal-dialog>

    <mc-payment-dialog
      [invoice]="paying()"
      (paid)="onUpdated($event)"
      (closed)="paying.set(null)"
    />
    <mc-credit-note-wizard
      [invoice]="crediting()"
      (credited)="onUpdated($event)"
      (closed)="crediting.set(null)"
    />
    <mc-pdf-preview-dialog [request]="pdf()" (closed)="pdf.set(null)" />
  `,
})
export class InvoiceFormPage implements HasUnsavedChanges {
  /** Route parameter: an invoice id, or `nouvelle`. */
  readonly id = input.required<string>();
  /** `?patient=<id>` of a new invoice (patient « Factures » tab). */
  readonly patient = input<string | undefined>();
  /** `?consultation=<id>` of a new invoice. */
  readonly consultation = input<string | undefined>();

  protected readonly text = text;
  protected readonly listUrl = BILLING_URL;
  protected readonly appLabel = fr.apps.billing;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly columnsClass = FORM_COLUMNS_CLASS;
  protected readonly linkClass = LINK_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly date = formatDate;
  protected readonly patientLink = (id: string): string => patientUrl({ id });
  protected readonly lineColumns = LINE_COLUMNS;
  protected readonly paymentColumns = PAYMENT_COLUMNS;
  protected readonly creditColumns = CREDIT_COLUMNS;
  protected readonly lineId = (line: InvoiceLine): string => line.id;
  protected readonly lineLabel = (line: InvoiceLine): string => line.label;
  protected readonly paymentId = (payment: Payment): string => payment.id;
  protected readonly paymentLabel = (payment: Payment): string =>
    text.payments.receiptFor(formatMoney(payment.amount), formatDate(payment.paid_on));
  protected readonly creditId = (note: CreditNote): string => note.id;
  protected readonly creditLabel = (note: CreditNote): string => note.number;
  protected readonly paymentActions = [
    {
      id: 'receipt',
      label: text.payments.receipt,
      ariaLabel: (payment: Payment) => `${text.payments.receipt} — ${this.paymentLabel(payment)}`,
    },
  ];

  private readonly api = inject(Api);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);
  private readonly view = viewChild.required(FormView);

  protected readonly invoice = signal<Invoice | null>(null);
  protected readonly loading = signal(false);
  protected readonly loadError = signal(false);
  protected readonly acts = signal<readonly BillingAct[]>([]);
  protected readonly actsError = signal(false);
  protected readonly pendingAction = signal<PendingAction | null>(null);
  protected readonly actionPending = signal(false);
  protected readonly paying = signal<Invoice | null>(null);
  protected readonly crediting = signal<Invoice | null>(null);
  protected readonly pdf = signal<PdfRequest | null>(null);
  private readonly newPatientName = signal<string | null>(null);

  private readonly roles = computed(() => this.auth.user()?.roles);
  protected readonly isNew = computed(() => this.id() === 'nouvelle');
  protected readonly isDraft = computed(() => {
    const invoice = this.invoice();
    return this.isNew() || (invoice?.status === 'draft' && !invoice.is_archived);
  });
  protected readonly canOpenPatients = computed(() => canOpenApp(this.roles(), 'patients'));
  protected readonly editable = computed(() => canManageBilling(this.roles()) && this.isDraft());
  protected readonly canIssue = computed(() => !this.isNew() && this.editable());
  protected readonly canPay = computed(() => {
    const invoice = this.invoice();
    return (
      canManageBilling(this.roles()) &&
      !!invoice?.number &&
      invoice.status !== 'cancelled' &&
      (toCents(invoice.remaining) ?? 0) > 0
    );
  });
  protected readonly canCredit = computed(() => {
    const invoice = this.invoice();
    return (
      canIssueCreditNote(this.roles()) &&
      !!invoice?.number &&
      (toCents(creditable(invoice)) ?? 0) > 0
    );
  });
  /** EF-64, D-60: doctor and secretary only (organism and registration number, D-10). */
  protected readonly canSimulate = computed(() => {
    const invoice = this.invoice();
    return (
      canManageBilling(this.roles()) &&
      !!invoice &&
      !invoice.is_archived &&
      invoice.lines.length > 0
    );
  });
  protected readonly steps = computed(() => statusSteps(this.invoice()?.status ?? 'draft'));
  protected readonly name = computed(() => {
    const invoice = this.invoice();
    if (invoice) return invoiceName(invoice);
    const patient = this.newPatientName();
    return patient ? text.invoiceName(null, patient) : text.newInvoiceTitle;
  });
  protected readonly banner = computed(() => {
    const invoice = this.invoice();
    if (invoice?.is_archived) return text.form.archivedBanner;
    if (invoice?.number) return text.form.readOnly;
    if (!canManageBilling(this.roles()) && !this.isNew()) return text.form.readOnlyRole;
    return null;
  });

  protected readonly patientText = new FormControl('', { nonNullable: true });
  protected readonly lines = new FormArray<LineGroup>([]);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    patient: [
      '',
      (control: AbstractControl): ValidationErrors | null =>
        control.value ? null : { patient: text.form.patientRequired },
    ],
    lines: this.lines,
    discount_type: ['amount' as DiscountTypeEnum],
    discount_value: ['0', (control: AbstractControl) => this.discountValidator(control)],
  });

  private readonly value = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map(() => this.form.getRawValue()),
    ),
    { initialValue: this.form.getRawValue() },
  );
  /** Acts of the catalog, plus those already on the draft (an act deactivated since). */
  protected readonly actOptions = computed<readonly BillingAct[]>(() => {
    const options = new Map(this.acts().map((act) => [act.id, act]));
    for (const line of this.invoice()?.lines ?? []) {
      if (!options.has(line.act)) {
        options.set(line.act, {
          id: line.act,
          code: line.act_code,
          label: line.label,
          price: line.unit_price,
        });
      }
    }
    return [...options.values()];
  });
  private readonly preview = computed(() => {
    const value = this.value();
    const prices = new Map(this.actOptions().map((act) => [act.id, act.price]));
    return draftPreview(
      value.lines.map((line) => ({
        unitPrice: prices.get(line.act) ?? null,
        quantity: QUANTITY.test(line.quantity) ? Number(line.quantity) : null,
      })),
      value.discount_type,
      value.discount_value,
    );
  });
  protected readonly totals = computed(() => {
    const invoice = this.invoice();
    if (!this.editable() && invoice) {
      const rows: { key: string; label: string; value: string; strong?: boolean }[] = [
        { key: 'subtotal', label: text.form.subtotal, value: invoice.subtotal },
        { key: 'discount', label: text.form.discount, value: invoice.discount },
        { key: 'total', label: text.form.total, value: invoice.total, strong: true },
      ];
      if (invoice.number) {
        if ((toCents(invoice.credited) ?? 0) > 0) {
          rows.push({ key: 'credited', label: text.form.credited, value: invoice.credited });
        }
        rows.push(
          { key: 'paid', label: text.form.paid, value: invoice.paid },
          { key: 'remaining', label: text.form.remaining, value: invoice.remaining, strong: true },
        );
      }
      return rows.map((row) => ({
        ...row,
        strong: !!row.strong,
        danger: row.key === 'remaining' && (toCents(row.value) ?? 0) > 0,
        value: formatMoney(row.value),
      }));
    }
    const preview = this.preview();
    return [
      { key: 'subtotal', label: text.form.subtotal, value: preview.subtotal, strong: false },
      { key: 'discount', label: text.form.discount, value: preview.discount, strong: false },
      { key: 'total', label: text.form.total, value: preview.total, strong: true },
    ].map((row) => ({ ...row, danger: false, value: formatMoney(row.value) }));
  });
  protected readonly dialog = computed(() => {
    const action = this.pendingAction();
    const invoice = this.invoice();
    if (!action || !invoice) return { heading: '', body: '', confirm: '' };
    const patient = invoicePatientName(invoice.patient);
    return action === 'issue'
      ? {
          heading: text.actions.issueHeading(patient),
          body: text.actions.issueBody(patient, formatMoney(invoice.total)),
          confirm: text.actions.issue,
        }
      : {
          heading: text.actions.archiveHeading(patient),
          body: text.actions.archiveBody(patient),
          confirm: text.actions.archive,
        };
  });

  constructor() {
    // The discount check depends on the lines and the discount type.
    this.form.valueChanges.subscribe(() =>
      this.form.controls.discount_value.updateValueAndValidity({ emitEvent: false }),
    );
    effect(() => {
      this.id();
      untracked(() => void this.load());
    });
    effect(() => {
      if (this.editable()) untracked(() => void this.loadActs());
    });
  }

  canLeave(): boolean | Promise<boolean> {
    return this.view().canLeave();
  }

  // --- Loading --------------------------------------------------------------------------------

  async load(): Promise<void> {
    this.loadError.set(false);
    if (this.isNew()) {
      this.invoice.set(null);
      this.reset(null);
      await this.prefillPatient();
      return;
    }
    if (!UUID.test(this.id())) {
      void this.router.navigateByUrl('/404', { skipLocationChange: true });
      return;
    }
    this.loading.set(true);
    try {
      const invoice = await this.api.invoke(invoicesRetrieve, { id: this.id() }, silentErrors());
      this.invoice.set(invoice);
      this.reset(invoice);
    } catch (error: unknown) {
      const apiError = asApiError(error);
      if (apiError.status === 404) {
        void this.router.navigateByUrl('/404', { skipLocationChange: true });
      } else if (apiError.status !== 401) {
        this.loadError.set(true);
      }
    } finally {
      this.loading.set(false);
    }
  }

  /** Every page of active acts (EF-45); a failure leaves a message, the draft stays readable. */
  private async loadActs(): Promise<void> {
    if (this.acts().length > 0) return;
    this.actsError.set(false);
    const acts: BillingAct[] = [];
    try {
      for (let page = 1; page <= 20; page++) {
        const result = await this.api.invoke(billingActsList, { page }, silentErrors());
        acts.push(...result.results);
        if (!result.next) break;
      }
      this.acts.set(acts);
    } catch {
      this.actsError.set(true);
    }
  }

  private async prefillPatient(): Promise<void> {
    const id = this.patient();
    if (!id || !UUID.test(id)) return;
    try {
      const patient = await this.api.invoke(patientsRetrieve, { id }, silentErrors());
      const label = patientName(patient);
      this.newPatientName.set(label);
      this.patientText.setValue(`${label} (${patient.file_number})`);
      this.form.controls.patient.setValue(patient.id);
      this.form.markAsPristine();
    } catch {
      // Unknown patient: the field stays empty and required.
    }
  }

  private reset(invoice: Invoice | null): void {
    this.lines.clear({ emitEvent: false });
    for (const line of invoice?.lines ?? []) {
      this.lines.push(this.lineGroup(line.act, String(line.quantity)), { emitEvent: false });
    }
    this.form.reset({
      patient: invoice?.patient.id ?? '',
      discount_type: invoice?.discount_type ?? 'amount',
      discount_value: toInputMoney(invoice?.discount_value ?? '0'),
    });
  }

  private lineGroup(act = '', quantity = '1'): LineGroup {
    return new FormGroup({
      act: new FormControl(act, { nonNullable: true, validators: Validators.required }),
      quantity: new FormControl(quantity, { nonNullable: true, validators: quantityValidator }),
    });
  }

  // --- Editing ------------------------------------------------------------------------------

  protected readonly searchPatients = async (
    term: string,
  ): Promise<readonly AutocompleteOption<{ id: string; label: string }>[]> => {
    const page = await this.api.invoke(
      patientsList,
      { search: term, status: 'active', page: 1 },
      silentErrors(),
    );
    return page.results.map((patient) => ({
      id: patient.id,
      label: patientName(patient),
      hint: patient.file_number,
      value: { id: patient.id, label: patientName(patient) },
    }));
  };

  protected pickPatient(patient: { id: string; label: string }): void {
    this.newPatientName.set(patient.label);
    this.form.controls.patient.setValue(patient.id);
    this.form.controls.patient.markAsDirty();
  }

  protected patientError(): string | null {
    return controlError(this.form.controls.patient);
  }

  protected patientLabel(invoice: Invoice): string {
    return `${invoicePatientName(invoice.patient)} (${invoice.patient.file_number})`;
  }

  protected addLine(): void {
    this.lines.push(this.lineGroup());
    this.lines.markAsDirty();
  }

  protected removeLine(index: number): void {
    this.lines.removeAt(index);
    this.lines.markAsDirty();
  }

  protected lineError(line: LineGroup, field: 'act' | 'quantity'): string | null {
    const control = line.controls[field];
    if (field === 'act' && control.touched && control.errors?.['required']) {
      return text.form.actRequired;
    }
    return controlError(control);
  }

  protected lineAmount(index: number): string {
    const line = this.value().lines[index];
    const act = this.actOptions().find((option) => option.id === line?.act);
    if (!line || !act || !QUANTITY.test(line.quantity)) return formatMoney(null);
    return formatMoney(((toCents(act.price) ?? 0) * Number(line.quantity)) / 100);
  }

  private discountValidator(control: AbstractControl): ValidationErrors | null {
    const value = String(control.value ?? '').trim();
    if (!MONEY_PATTERN.test(value)) return { discount: text.form.discountError };
    if (!this.form) return null; // first run, while the form is being built
    const raw = this.form.getRawValue();
    if (raw.discount_type === 'percent' && (toCents(value) ?? 0) > 10000) {
      return { percent: text.form.percentError };
    }
    const prices = new Map(this.actOptions().map((act) => [act.id, act.price]));
    const preview = draftPreview(
      raw.lines.map((line) => ({
        unitPrice: prices.get(line.act) ?? null,
        quantity: QUANTITY.test(line.quantity) ? Number(line.quantity) : null,
      })),
      raw.discount_type,
      value,
    );
    return preview.discountTooHigh ? { tooHigh: text.form.discountTooHigh } : null;
  }

  protected discountError(): string | null {
    this.value(); // re-read when the lines or the type change
    return controlError(this.form.controls.discount_value);
  }

  // --- Save (create / update the draft, RG-20: no totals sent) -------------------------------

  protected readonly save = (value: ReturnType<typeof this.form.getRawValue>) => {
    const body = {
      lines: value.lines.map((line) => ({ act: line.act, quantity: Number(line.quantity) })),
      discount_type: value.discount_type,
      discount_value: toApiMoney(value.discount_value),
    };
    const invoice = this.invoice();
    if (!invoice) {
      const consultation = this.consultation();
      return this.api.invoke(
        invoicesCreate,
        {
          body: {
            ...body,
            patient: value.patient,
            ...(consultation && UUID.test(consultation) ? { consultation } : {}),
          },
        },
        silentErrors(),
      );
    }
    return this.api.invoke(
      invoicesPartialUpdate,
      { id: invoice.id, body: { ...body, version: invoice.version } },
      silentErrors(),
    );
  };

  protected readonly savedMessage = (result: unknown): string => {
    const name = invoiceName(result as Invoice);
    return this.isNew() ? text.form.created(name) : text.form.saved(name);
  };

  protected onSaved(result: unknown): void {
    const invoice = result as Invoice;
    if (this.isNew()) {
      void this.router.navigateByUrl(invoiceUrl(invoice), { replaceUrl: true });
      return;
    }
    this.invoice.set(invoice);
    if (!this.form.dirty) this.reset(invoice);
  }

  /** A payment or a credit note was recorded: the server's invoice replaces ours. */
  protected onUpdated(invoice: Invoice): void {
    this.paying.set(null);
    this.crediting.set(null);
    this.invoice.set(invoice);
    this.reset(invoice);
  }

  // --- Issue, archive -----------------------------------------------------------------------

  protected ask(action: PendingAction): void {
    if (action === 'issue' && this.form.dirty) {
      this.notifications.error(text.actions.issueUnsaved);
      return;
    }
    this.pendingAction.set(action);
  }

  protected closeDialog(): void {
    if (!this.actionPending()) this.pendingAction.set(null);
  }

  protected async confirm(): Promise<void> {
    const action = this.pendingAction();
    const invoice = this.invoice();
    if (!action || !invoice || this.actionPending()) return;
    this.actionPending.set(true);
    try {
      const body = { version: invoice.version };
      if (action === 'issue') {
        const issued = await this.api.invoke(
          invoicesIssue,
          { id: invoice.id, body },
          silentErrors(),
        );
        this.invoice.set(issued);
        this.reset(issued);
        this.notifications.success(text.actions.issued(issued.number ?? ''));
      } else {
        await this.api.invoke(invoicesArchive, { id: invoice.id, body }, silentErrors());
        this.form.markAsPristine();
        this.notifications.success(text.actions.archived(invoicePatientName(invoice.patient)));
        void this.router.navigateByUrl(BILLING_URL);
      }
    } catch (error: unknown) {
      const apiError = asApiError(error);
      if (apiError.status !== 401) {
        // 400 invoice_empty, 409 stale_version / invoice_issued: the server's sentence.
        this.notifications.error(apiError.message);
        if (apiError.status === 409) void this.load();
      }
    } finally {
      this.actionPending.set(false);
      this.pendingAction.set(null);
    }
  }

  // --- PDFs (audited by the API) -------------------------------------------------------------

  protected print(invoice: Invoice): void {
    const id = invoice.id;
    this.pdf.set({
      name: invoiceName(invoice),
      fileName: `${invoice.number}.pdf`,
      load: () => this.api.invoke(invoicesPdf, { id }, silentErrors()),
    });
  }

  /** EF-65: the care sheet pre-filled from the consultation and the invoice (audited). */
  protected printCareSheet(invoice: Invoice): void {
    const id = invoice.id;
    this.pdf.set({
      name: text.amo.careSheetName(invoice.number ?? ''),
      fileName: `feuille-de-soins-${invoice.number ?? ''}.pdf`,
      load: () => this.api.invoke(invoicesCareSheet, { id }, silentErrors()),
    });
  }

  protected onPaymentAction(event: RowActionEvent<Payment>): void {
    const payment = event.row;
    const invoice = this.invoice();
    this.pdf.set({
      name: text.payments.receiptName(formatDate(payment.paid_on)),
      fileName: `recu-${invoice?.number ?? ''}-${payment.paid_on}.pdf`,
      load: () => this.api.invoke(paymentsReceipt, { id: payment.id }, silentErrors()),
    });
  }
}
