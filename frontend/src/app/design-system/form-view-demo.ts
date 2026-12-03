import { ChangeDetectionStrategy, Component, inject, signal, viewChild } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Observable, map, switchMap, throwError, timer } from 'rxjs';

import { ApiError } from '../core/http/api-error';
import { NotificationService } from '../core/notifications/notification.service';
import { fr } from '../i18n/fr';
import { SECONDARY_BUTTON_CLASS } from '../ui/buttons/button-classes';
import { FormField, INPUT_CLASS, controlError, describedBy } from '../ui/forms/form-field';
import { FORM_COLUMNS_CLASS, FormLatest, FormView } from '../ui/form-view/form-view';
import { CompareFields } from '../ui/form-view/form-view.model';
import { Notebook, NotebookPage } from '../ui/form-view/notebook';
import { SmartCounter, SmartCounters } from '../ui/form-view/smart-counter';
import { StatusControl, StatusOption } from '../ui/form-view/status-control';
import { SaveIndicator } from '../ui/form-view/save-indicator';
import { StatusStepper } from '../ui/form-view/status-stepper';
import { HasUnsavedChanges } from '../ui/form-view/unsaved-changes.guard';
import { FORM_WITH_CHATTER_CLASS } from '../ui/chatter/chatter';
import { ChatterDemo } from './chatter-demo';

type DemoFormState = 'data' | 'loading' | 'error';
type Field =
  | 'last_name'
  | 'first_name'
  | 'phone'
  | 'email'
  | 'birth_date'
  | 'coverage'
  | 'address'
  | 'emergency_contact'
  | 'insurance_number';

/** Fictitious patient of the demo (approved FichePatient mockup); never a real person. */
const DEMO_RECORD = {
  last_name: 'Amrani',
  first_name: 'Youssef',
  phone: '06 12 34 56 78',
  email: 'y.amrani@example.ma',
  birth_date: '1984-03-14',
  coverage: 'CNSS',
  address: '12 rue Ibn Sina, Maârif, Casablanca',
  emergency_contact: 'Fatima Amrani · 06 98 76 54 32',
  insurance_number: '',
};

/** Fake API rules of the demo: transitions allowed from each state. */
const PATIENT_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  active: ['follow'],
  follow: ['active'],
};
const INVOICE_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  draft: ['issued'],
  issued: ['paid'],
  paid: [],
};

const DEMO_DELAY_MS = 800;

/**
 * Form view demo of the style guide (T-18): smart counters, segmented status control,
 * numbered stepper, sheet with two columns and notebook tabs, save with the §9.4 states,
 * unsaved-changes guard and the RG-26 stale-version dialog (« Simuler une modification
 * concurrente » makes the next save answer 409).
 */
@Component({
  selector: 'mc-form-view-demo',
  imports: [
    FormField,
    FormView,
    Notebook,
    NotebookPage,
    ReactiveFormsModule,
    RouterLink,
    SaveIndicator,
    SmartCounter,
    SmartCounters,
    StatusControl,
    StatusStepper,
    ChatterDemo,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="flex flex-wrap items-center gap-4">
      <div
        role="group"
        [attr.aria-label]="text.formStates"
        class="inline-flex rounded-control border border-border bg-surface p-[3px]"
      >
        @for (state of states; track state) {
          <button
            type="button"
            [attr.aria-pressed]="formState() === state"
            [attr.data-form-state]="state"
            class="h-8 rounded-[7px] px-3 text-13 font-medium"
            [class]="formState() === state ? 'bg-primary text-on-primary' : 'text-text hover:bg-bg'"
            (click)="formState.set(state)"
          >
            {{ text.listStateLabels[state] }}
          </button>
        }
      </div>
      <label class="inline-flex items-center gap-2 text-13 text-text">
        <input
          type="checkbox"
          data-testid="simulate-conflict"
          class="size-4 accent-primary"
          [checked]="conflict()"
          (change)="conflict.set($any($event.target).checked)"
        />
        {{ text.formConflict }}
      </label>
    </div>

    <div [class]="layoutClass" data-testid="form-view-demo">
      <mc-form-view
        [form]="form"
        [pendingDraft]="chatterDemo.hasDraft()"
        [save]="save"
        [recordName]="patientName"
        [saveLabel]="text.formSave"
        [savedMessage]="text.formSaved"
        [loading]="formState() === 'loading'"
        [error]="formState() === 'error'"
        [compareFields]="compareFields"
        [fetchLatest]="fetchLatest"
        (reload)="reload()"
        (retry)="formState.set('data')"
      >
        <a formActions routerLink="/design-system" [class]="secondaryClass">{{
          text.formNewAppointment
        }}</a>
        <mc-status-control
          formStatus
          [label]="text.formPatientStatus"
          [options]="patientStatuses"
          [value]="patientStatus()"
          [allowed]="patientAllowed()"
          (statusChange)="setPatientStatus($event)"
        />
        <mc-smart-counters formCounters [label]="text.formCountersLabel">
          <mc-smart-counter
            [count]="3"
            [label]="text.formCounters.appointments"
            link="/design-system"
            [queryParams]="{ patient: '12' }"
          />
          <mc-smart-counter
            [count]="5"
            [label]="text.formCounters.consultations"
            link="/design-system"
            [queryParams]="{ patient: '12' }"
          />
          <mc-smart-counter
            [count]="2"
            [label]="text.formCounters.invoices"
            link="/design-system"
            [queryParams]="{ patient: '12' }"
          />
          <mc-smart-counter
            amount="450.00"
            [label]="text.formCounters.due"
            link="/design-system"
            [queryParams]="{ patient: '12', unpaid: '1' }"
          />
        </mc-smart-counters>

        <h3 class="font-display text-24 font-extrabold tracking-tight">{{ patientName }}</h3>
        <div [class]="columnsClass">
          @for (field of mainFields; track field.name) {
            <mc-form-field
              [fieldId]="'demo-' + field.name"
              [label]="field.label"
              [error]="error(field.name)"
            >
              @if (field.name === 'coverage') {
                <select
                  [id]="'demo-' + field.name"
                  [class]="inputClass"
                  [formControl]="form.controls.coverage"
                >
                  @for (option of coverages; track option) {
                    <option [value]="option">{{ option }}</option>
                  }
                </select>
              } @else {
                <input
                  [id]="'demo-' + field.name"
                  [type]="field.type"
                  [class]="inputClass"
                  [formControl]="form.controls[field.name]"
                  [attr.aria-invalid]="!!error(field.name)"
                  [attr.aria-describedby]="
                    describedBy('demo-' + field.name, false, error(field.name))
                  "
                />
              }
            </mc-form-field>
          }
        </div>
        <mc-notebook [label]="text.formNotebook">
          <mc-notebook-page pageId="contact" [label]="text.formTabs.contact">
            <div [class]="columnsClass">
              @for (field of contactFields; track field.name) {
                <mc-form-field
                  [fieldId]="'demo-' + field.name"
                  [label]="field.label"
                  [error]="error(field.name)"
                >
                  <input
                    [id]="'demo-' + field.name"
                    type="text"
                    [class]="inputClass"
                    [formControl]="form.controls[field.name]"
                    [attr.aria-invalid]="!!error(field.name)"
                    [attr.aria-describedby]="
                      describedBy('demo-' + field.name, false, error(field.name))
                    "
                  />
                </mc-form-field>
              }
            </div>
          </mc-notebook-page>
          <mc-notebook-page pageId="coverage" [label]="text.formTabs.coverage">
            <div [class]="columnsClass">
              <mc-form-field
                fieldId="demo-insurance_number"
                [label]="text.formFields.insurance_number"
                [hint]="text.formInsuranceHint"
                [error]="error('insurance_number')"
              >
                <input
                  id="demo-insurance_number"
                  type="text"
                  [class]="inputClass"
                  [formControl]="form.controls.insurance_number"
                  [attr.aria-invalid]="!!error('insurance_number')"
                  [attr.aria-describedby]="
                    describedBy('demo-insurance_number', true, error('insurance_number'))
                  "
                />
              </mc-form-field>
            </div>
          </mc-notebook-page>
          <mc-notebook-page pageId="invoice" [label]="text.formTabs.invoice">
            <div class="flex flex-wrap items-center gap-4">
              <span class="text-14 font-semibold">FAC-2026-00042</span>
              <mc-status-stepper
                [label]="text.formInvoiceStatus"
                [steps]="invoiceSteps"
                [value]="invoiceStatus()"
                [allowed]="invoiceAllowed()"
                (statusChange)="setInvoiceStatus($event)"
              />
            </div>
          </mc-notebook-page>
        </mc-notebook>
      </mc-form-view>
      <div
        data-testid="save-indicator-demo"
        class="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-panel border border-border bg-surface px-5 py-3"
      >
        <span class="text-13 font-semibold text-text-muted">{{ text.autosaveDemo }}</span>
        <mc-save-indicator status="saved" savedAt="10:51" />
        <mc-save-indicator status="saving" />
        <mc-save-indicator status="idle" [dirty]="true" />
        <mc-save-indicator status="error" [dirty]="true" />
      </div>
      <mc-chatter-demo #chatterDemo />
    </div>
  `,
})
export class FormViewDemo implements HasUnsavedChanges {
  protected readonly text = fr.pages.designSystem;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly columnsClass = FORM_COLUMNS_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly states: readonly DemoFormState[] = ['data', 'loading', 'error'];
  protected readonly formState = signal<DemoFormState>('data');
  protected readonly conflict = signal(false);
  protected readonly patientName = 'Youssef Amrani';
  protected readonly coverages = ['CNSS', 'CNOPS', fr.pages.designSystem.demoLabels.uninsured];

  private readonly notifications = inject(NotificationService);
  private readonly view = viewChild.required(FormView);
  protected readonly layoutClass = 'mt-4 ' + FORM_WITH_CHATTER_CLASS;

  private readonly labels = fr.pages.designSystem.formFields;
  protected readonly mainFields: readonly { name: Field; label: string; type: string }[] = [
    { name: 'last_name', label: this.labels.last_name, type: 'text' },
    { name: 'first_name', label: this.labels.first_name, type: 'text' },
    { name: 'phone', label: this.labels.phone, type: 'tel' },
    { name: 'email', label: this.labels.email, type: 'email' },
    { name: 'birth_date', label: this.labels.birth_date, type: 'date' },
    { name: 'coverage', label: this.labels.coverage, type: 'text' },
  ];
  protected readonly contactFields: readonly { name: Field; label: string }[] = [
    { name: 'address', label: this.labels.address },
    { name: 'emergency_contact', label: this.labels.emergency_contact },
  ];
  protected readonly compareFields: CompareFields = { ...this.labels };

  protected readonly form = inject(FormBuilder).nonNullable.group({
    last_name: [DEMO_RECORD.last_name, Validators.required],
    first_name: [DEMO_RECORD.first_name, Validators.required],
    phone: [DEMO_RECORD.phone, Validators.required],
    email: [DEMO_RECORD.email, Validators.email],
    birth_date: [DEMO_RECORD.birth_date],
    coverage: [DEMO_RECORD.coverage],
    address: [DEMO_RECORD.address],
    emergency_contact: [DEMO_RECORD.emergency_contact],
    insurance_number: [DEMO_RECORD.insurance_number, Validators.required],
  });

  /**
   * What the fake server holds. Like the real API (RG-26), a save based on an older
   * version than the server's is refused with 409; a simulated conflict changes the
   * phone and the birth date behind the user.
   */
  private server = { ...DEMO_RECORD };
  private serverVersion = 1;
  /** Version the form was loaded or last saved with (sent with every save). */
  private formVersion = 1;

  protected readonly patientStatuses: readonly StatusOption[] = [
    { value: 'active', label: this.text.demoLabels.active },
    { value: 'follow', label: this.text.followUp },
    { value: 'archived', label: this.text.demoLabels.archived },
  ];
  protected readonly patientStatus = signal('active');
  protected readonly patientAllowed = signal<readonly string[]>(PATIENT_TRANSITIONS['active']);
  protected readonly invoiceSteps: readonly StatusOption[] = [
    { value: 'draft', label: this.text.formInvoiceSteps.draft },
    { value: 'issued', label: this.text.formInvoiceSteps.issued },
    { value: 'paid', label: this.text.formInvoiceSteps.paid },
  ];
  protected readonly invoiceStatus = signal('draft');
  protected readonly invoiceAllowed = signal<readonly string[]>(INVOICE_TRANSITIONS['draft']);

  protected error(name: Field): string | null {
    return controlError(this.form.controls[name]);
  }

  canLeave(): boolean | Promise<boolean> {
    return this.view().canLeave();
  }

  protected readonly save = (value: typeof DEMO_RECORD): Observable<unknown> =>
    timer(DEMO_DELAY_MS).pipe(
      switchMap(() => {
        if (this.conflict()) {
          this.server = { ...this.server, phone: '06 61 22 08 45', birth_date: '1984-03-15' };
          this.serverVersion += 1;
          this.conflict.set(false);
        }
        if (this.formVersion !== this.serverVersion) {
          return throwError(
            () =>
              new ApiError(
                409,
                'stale_version',
                fr.errors.stale_version,
                {},
                {
                  modified_by: 'Salma Idrissi',
                  modified_at: new Date().toISOString(),
                },
              ),
          );
        }
        this.server = { ...value };
        this.serverVersion += 1;
        this.formVersion = this.serverVersion;
        return timer(0).pipe(map(() => ({ version: this.serverVersion })));
      }),
    );

  protected readonly fetchLatest: FormLatest = () =>
    timer(DEMO_DELAY_MS / 2).pipe(map(() => ({ ...this.server })));

  protected reload(): void {
    this.form.reset({ ...this.server });
    this.formVersion = this.serverVersion;
  }

  protected setPatientStatus(status: string): void {
    this.patientStatus.set(status);
    this.patientAllowed.set(PATIENT_TRANSITIONS[status] ?? []);
    const label = this.patientStatuses.find((option) => option.value === status)?.label ?? status;
    this.notifications.success(this.text.formStatusChanged(this.patientName, label));
  }

  protected setInvoiceStatus(status: string): void {
    this.invoiceStatus.set(status);
    this.invoiceAllowed.set(INVOICE_TRANSITIONS[status] ?? []);
    const label = this.invoiceSteps.find((step) => step.value === status)?.label ?? status;
    this.notifications.success(this.text.formInvoiceChanged('FAC-2026-00042', label));
  }
}
