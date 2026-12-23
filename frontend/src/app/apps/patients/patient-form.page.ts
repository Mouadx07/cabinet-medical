import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { from } from 'rxjs';

import {
  Api,
  appointmentsList,
  chatterPatientAddNote,
  chatterPatientFeed,
  patientsArchive,
  patientsCounts,
  patientsCreate,
  patientsDuplicateCheck,
  patientsExportRecord,
  patientsExportRecordPdf,
  patientsPartialUpdate,
  patientsRecord,
  patientsRestore,
  patientsRetrieve,
} from '../../core/api';
import { ApiFnRequired } from '../../core/api/api';
import { COVERAGE_ORGANISM_ENUM } from '../../core/api/models/coverage-organism-enum-array';
import { CoverageOrganismEnum } from '../../core/api/models/coverage-organism-enum';
import { DuplicateCandidate } from '../../core/api/models/duplicate-candidate';
import { MedicalRecord } from '../../core/api/models/medical-record';
import { Patient } from '../../core/api/models/patient';
import { PatientCounts } from '../../core/api/models/patient-counts';
import { PatientCreateRequest } from '../../core/api/models/patient-create-request';
import { SexEnum } from '../../core/api/models/sex-enum';
import { VersionRequest } from '../../core/api/models/version-request';
import { AuthService } from '../../core/auth/auth.service';
import { hasRole } from '../../core/auth/roles';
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
import { Chatter, FORM_WITH_CHATTER_CLASS } from '../../ui/chatter/chatter';
import { ChatterSource } from '../../ui/chatter/chatter.model';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import { FormField, INPUT_CLASS, controlError, describedBy } from '../../ui/forms/form-field';
import { formatDate, formatPhone, formatTime } from '../../ui/format/format';
import {
  FORM_COLUMNS_CLASS,
  FormLatest,
  FormView,
  SAVE_CANCELLED,
} from '../../ui/form-view/form-view';
import { CompareFields } from '../../ui/form-view/form-view.model';
import { SmartCounter, SmartCounters } from '../../ui/form-view/smart-counter';
import { StatusControl } from '../../ui/form-view/status-control';
import { HasUnsavedChanges } from '../../ui/form-view/unsaved-changes.guard';
import { initials } from '../../ui/list-view/list-view.model';
import { Notebook, NotebookPage } from '../../ui/form-view/notebook';
import { PatientIdentityBar } from '../../ui/patient-identity-bar/patient-identity-bar';
import { StatusBadge } from '../../ui/status-badge/status-badge';
import {
  MERGE_PATIENTS_URL,
  PATIENTS_URL,
  PATIENT_STATUSES,
  PatientAction,
  STATUS_OPTIONS,
  actionFor,
  ageLabel,
  allowedStatuses,
  birthDateValidator,
  cinValidator,
  coverageLabel,
  normalizeCin,
  normalizePhone,
  patientCounters,
  patientName,
  patientUrl,
  phoneValidator,
  sexLabel,
  todayIso,
} from './patients.model';
import { canManageBilling } from '../billing/billing.model';
import { AppointmentsTab } from './record/appointments-tab';
import { InvoicesTab } from './record/invoices-tab';
import { ConsultationsTab } from './record/consultations-tab';
import { DocumentsTab } from './record/documents-tab';
import { NEW_CONSULTATION_URL } from '../consultations/consultations.model';
import { allergyChips, saveBlob, withEntry } from './record/patient-record.model';
import { EntryKind, RecordEntry } from './record/record-entry-dialog';
import { RecordTab } from './record/record-tab';

const NAME_MAX_LENGTH = 100;
const JUSTIFICATION_MAX_LENGTH = 500;
const TEXTAREA_CLASS = INPUT_CLASS.replace('h-10', 'h-24 py-2');
const CHECKBOX_CLASS = 'size-4 shrink-0 accent-primary';

type TextField =
  | 'last_name'
  | 'first_name'
  | 'birth_date'
  | 'phone'
  | 'cin'
  | 'email'
  | 'address'
  | 'city'
  | 'emergency_contact_name'
  | 'emergency_contact_phone'
  | 'registration_number';
type FieldName = TextField | 'sex' | 'coverage_organism';

interface TextFieldConfig {
  readonly name: TextField;
  readonly type: 'text' | 'date' | 'tel' | 'email';
  readonly hint?: string;
}

interface PatientFormValue {
  last_name: string;
  first_name: string;
  sex: SexEnum | '';
  birth_date: string;
  phone: string;
  cin: string;
  email: string;
  address: string;
  city: string;
  emergency_contact_name: string;
  emergency_contact_phone: string;
  coverage_organism: CoverageOrganismEnum;
  registration_number: string;
  is_ald: boolean;
  reminder_consent: boolean;
}

type PatientBody = Omit<PatientCreateRequest, 'duplicate_justification'>;

const ACTION_CALLS: Readonly<
  Record<PatientAction, ApiFnRequired<{ id: string; body: VersionRequest }, Patient>>
> = {
  archive: patientsArchive,
  restore: patientsRestore,
};

const hints = fr.pages.patients.hints;

/** Fields of the sheet, by section (EF-12: the first five are required). */
const IDENTITY_FIELDS: readonly TextFieldConfig[] = [
  { name: 'last_name', type: 'text' },
  { name: 'first_name', type: 'text' },
  { name: 'birth_date', type: 'date' },
  { name: 'cin', type: 'text', hint: hints.cin },
];
const CONTACT_FIELDS: readonly TextFieldConfig[] = [
  { name: 'phone', type: 'tel', hint: hints.phone },
  { name: 'email', type: 'email' },
  { name: 'address', type: 'text' },
  { name: 'city', type: 'text' },
  { name: 'emergency_contact_name', type: 'text' },
  { name: 'emergency_contact_phone', type: 'tel', hint: hints.phone },
];

/** API body of the form: CIN and phones normalized like the server does (RG-06). */
function toBody(value: PatientFormValue): PatientBody {
  const cin = normalizeCin(value.cin);
  return {
    last_name: value.last_name.trim(),
    first_name: value.first_name.trim(),
    sex: value.sex as SexEnum,
    birth_date: value.birth_date,
    phone: normalizePhone(value.phone),
    cin: cin || null,
    email: value.email.trim(),
    address: value.address.trim(),
    city: value.city.trim(),
    emergency_contact_name: value.emergency_contact_name.trim(),
    emergency_contact_phone: normalizePhone(value.emergency_contact_phone),
    coverage_organism: value.coverage_organism,
    registration_number: value.registration_number.trim(),
    is_ald: value.is_ald,
    reminder_consent: value.reminder_consent,
  };
}

function isCandidateList(value: unknown): value is DuplicateCandidate[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'object' && item);
}

/**
 * Patient file. `/apps/patients/new` creates a file (EF-12): the files close to the typed
 * identity are listed before anything is saved (EF-13, RG-05) — a known CIN blocks the
 * creation, the same name + first name + birth date needs a justification (audited by the
 * API). `/apps/patients/<id>` shows the identity header with the computed age and the file
 * number (EF-18, RG-07), the smart counters the role may see (RG-30), the administrative
 * fields (version-checked, RG-26), the archive / restore status control with a confirmation
 * naming the patient (EF-17, RG-27) and the chatter (D-12). An archived or merged file is
 * read only; a merged one links to the kept file (EF-16).
 */
@Component({
  selector: 'mc-patient-form-page',
  imports: [
    AppointmentsTab,
    InvoicesTab,
    Chatter,
    ConsultationsTab,
    DocumentsTab,
    FormField,
    FormView,
    ModalDialog,
    NgTemplateOutlet,
    Notebook,
    NotebookPage,
    PatientIdentityBar,
    ReactiveFormsModule,
    RecordTab,
    RouterLink,
    SmartCounter,
    SmartCounters,
    StatusBadge,
    StatusControl,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col gap-4 px-5 py-5' },
  template: `
    <nav [attr.aria-label]="text.breadcrumb" class="text-sm">
      <ol class="flex flex-wrap items-center gap-2 text-text-muted">
        <li>
          <a [routerLink]="patientsUrl" [class]="linkClass">{{ appLabel }}</a>
        </li>
        <li aria-hidden="true">/</li>
        <li
          aria-current="page"
          class="min-w-0 font-semibold text-text wrap-anywhere"
          data-testid="breadcrumb-current"
        >
          {{ recordName() }}
        </li>
      </ol>
    </nav>

    <div [class]="record() ? withChatterClass : ''">
      <div class="flex min-w-0 flex-col gap-4">
        @if (record(); as patient) {
          <mc-patient-identity-bar
            [name]="recordName()"
            [initials]="avatar()"
            [identityLine]="identityLine()"
            [cin]="patient.cin ? text.cinLine(patient.cin) : ''"
            [fileNumber]="patient.file_number"
            [phone]="phone(patient.phone)"
            [coverageChips]="coverageChips()"
            [allergies]="allergyChips()"
            [allergiesUnavailable]="isDoctor() && medicalError()"
            [nextAppointment]="nextAppointment()"
          >
            <!-- D-42: the status control and the file's main actions live in the bar. -->
            @if (patient.status === 'merged') {
              <mc-status-badge [label]="mergedLabel" tone="info" />
            }
            @if (statusRecord(); as current) {
              <mc-status-control
                [label]="text.statusLabel"
                [options]="statusOptions"
                [value]="current.status"
                [allowed]="allowed()"
                [pending]="actionPending()"
                (statusChange)="onStatusChange($event)"
              />
            }
            @if (activeRecord(); as current) {
              <a
                data-testid="merge-action"
                [routerLink]="mergeUrl"
                [queryParams]="{ keep: current.id }"
                [class]="secondaryClass"
                >{{ text.mergeAction }}</a
              >
            }
            @if (isDoctor() && activeRecord(); as current) {
              <a
                data-testid="start-consultation"
                [routerLink]="newConsultationUrl"
                [queryParams]="{ patient: current.id }"
                [class]="primaryClass"
                >{{ text.startConsultation }}</a
              >
            }
            @if (isDoctor()) {
              <button
                type="button"
                data-testid="export-record"
                [class]="secondaryClass"
                (click)="exportOpen.set(true)"
              >
                {{ exportText.action }}
              </button>
            }
          </mc-patient-identity-bar>

          @if (patient.status === 'archived') {
            <p
              role="status"
              data-testid="archived-banner"
              class="rounded-control bg-surface-muted px-4 py-3 text-sm text-text"
            >
              {{ text.archivedBanner }}
            </p>
          } @else if (patient.status === 'merged') {
            <p
              role="status"
              data-testid="merged-banner"
              class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control bg-info-tint px-4 py-3 text-sm text-text"
            >
              <span>{{ text.mergedBanner }}</span>
              @if (patient.merged_into; as keptId) {
                <a data-testid="merged-link" [routerLink]="keptUrl(keptId)" [class]="linkClass">{{
                  keptLabel()
                }}</a>
              }
            </p>
          }
        }

        <mc-form-view
          [form]="form"
          [save]="save"
          [recordName]="recordName()"
          [saveLabel]="isNew() ? text.createSave : text.save"
          [pendingLabel]="isNew() ? text.creating : text.saving"
          [savedMessage]="savedMessage"
          [editable]="editable()"
          [loading]="loading()"
          [error]="loadError()"
          [errorTitle]="text.loadErrorOne"
          [compareFields]="isNew() ? null : compareFields"
          [fetchLatest]="isNew() ? null : fetchLatest"
          (saved)="onSaved($event)"
          (reload)="load(true)"
          (retry)="load(true)"
        >
          @if (counters().length > 0) {
            <mc-smart-counters formCounters [label]="text.countersLabel">
              @for (counter of counters(); track counter.key) {
                <mc-smart-counter
                  [attr.data-counter]="counter.key"
                  [count]="counter.count"
                  [amount]="counter.amount ?? null"
                  [label]="counter.label"
                  [link]="counter.link"
                  [queryParams]="counter.queryParams"
                />
              }
            </mc-smart-counters>
          }

          @if (isNew()) {
            <p class="text-13 text-text-muted">{{ text.createIntro }}</p>
          }

          <div [class]="columnsClass">
            <h2 class="text-15 font-bold md:col-span-2">{{ text.sections.identity }}</h2>
            @for (field of identityFields; track field.name) {
              <ng-container
                [ngTemplateOutlet]="textField"
                [ngTemplateOutletContext]="{ $implicit: field }"
              />
              @if (field.name === 'first_name') {
                <mc-form-field fieldId="patient-sex" [label]="labels.sex" [error]="error('sex')">
                  <select
                    id="patient-sex"
                    [class]="inputClass"
                    [formControl]="form.controls.sex"
                    [attr.aria-invalid]="!!error('sex')"
                    [attr.aria-describedby]="describedBy('patient-sex', false, error('sex'))"
                  >
                    <option value="" disabled>{{ text.chooseSex }}</option>
                    @for (sex of sexes; track sex) {
                      <option [value]="sex">{{ sexName(sex) }}</option>
                    }
                  </select>
                </mc-form-field>
              }
            }

            <h2 class="mt-2 text-15 font-bold md:col-span-2">{{ text.sections.contact }}</h2>
            @for (field of contactFields; track field.name) {
              <ng-container
                [ngTemplateOutlet]="textField"
                [ngTemplateOutletContext]="{ $implicit: field }"
              />
            }

            <h2 class="mt-2 text-15 font-bold md:col-span-2">{{ text.sections.coverage }}</h2>
            <mc-form-field
              fieldId="patient-coverage_organism"
              [label]="labels.coverage_organism"
              [error]="error('coverage_organism')"
            >
              <select
                id="patient-coverage_organism"
                [class]="inputClass"
                [formControl]="form.controls.coverage_organism"
              >
                @for (coverage of coverages; track coverage) {
                  <option [value]="coverage">{{ coverageName(coverage) }}</option>
                }
              </select>
            </mc-form-field>
            <ng-container
              [ngTemplateOutlet]="textField"
              [ngTemplateOutletContext]="{ $implicit: registrationField }"
            />
            <label class="flex items-center gap-2 text-sm text-text">
              <input
                type="checkbox"
                id="patient-is_ald"
                [class]="checkboxClass"
                [formControl]="form.controls.is_ald"
              />
              {{ labels.is_ald }}
            </label>
            <label class="flex items-center gap-2 text-sm text-text">
              <input
                type="checkbox"
                id="patient-reminder_consent"
                [class]="checkboxClass"
                [formControl]="form.controls.reminder_consent"
              />
              {{ labels.reminder_consent }}
            </label>
          </div>
        </mc-form-view>

        @if (record(); as patient) {
          <section
            class="rounded-panel border border-border bg-surface px-5 py-4"
            data-testid="patient-notebook"
          >
            <mc-notebook [label]="recordText.notebookLabel">
              @if (isDoctor()) {
                <mc-notebook-page pageId="dossier" [label]="recordText.tabs.record">
                  <mc-record-tab
                    [patientId]="patient.id"
                    [record]="medicalRecord()"
                    [error]="medicalError()"
                    [editable]="patient.status === 'active'"
                    (reload)="loadMedicalRecord()"
                    (entryChanged)="onEntryChanged($event)"
                  />
                </mc-notebook-page>
                <mc-notebook-page pageId="consultations" [label]="recordText.tabs.consultations">
                  <mc-consultations-tab [patientId]="patient.id" />
                </mc-notebook-page>
                <mc-notebook-page pageId="documents" [label]="recordText.tabs.documents">
                  <mc-documents-tab
                    [patientId]="patient.id"
                    [editable]="patient.status === 'active'"
                    (changed)="refreshCounts()"
                  />
                </mc-notebook-page>
              }
              <mc-notebook-page pageId="rendez-vous" [label]="recordText.tabs.appointments">
                <mc-appointments-tab [patientId]="patient.id" />
              </mc-notebook-page>
              @if (seesInvoices()) {
                <mc-notebook-page pageId="factures" [label]="recordText.tabs.invoices">
                  <mc-invoices-tab
                    [patientId]="patient.id"
                    [canCreate]="patient.status === 'active' && canInvoice()"
                  />
                </mc-notebook-page>
              }
            </mc-notebook>
          </section>
        }
      </div>

      @if (record(); as patient) {
        <mc-chatter [source]="chatterSource()!" [canAddNote]="patient.status !== 'merged'" />
      }
    </div>

    <ng-template #textField let-field>
      <mc-form-field
        [fieldId]="'patient-' + field.name"
        [label]="fieldLabel(field)"
        [hint]="field.hint ?? null"
        [error]="error(field.name)"
      >
        <input
          [id]="'patient-' + field.name"
          [type]="field.type"
          autocomplete="off"
          [class]="inputClass"
          [formControl]="control(field)"
          [attr.aria-invalid]="!!error(field.name)"
          [attr.aria-describedby]="
            describedBy('patient-' + field.name, !!field.hint, error(field.name))
          "
        />
      </mc-form-field>
    </ng-template>

    <mc-modal-dialog
      [open]="exportOpen()"
      [heading]="exportText.heading(recordName())"
      [dismissible]="exportPending() === null"
      (dismissed)="closeExport()"
    >
      <p body>{{ exportText.body }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          [class]="secondaryClass"
          [disabled]="exportPending() !== null"
          (click)="closeExport()"
        >
          {{ exportText.close }}
        </button>
        <button
          type="button"
          data-testid="export-json"
          [class]="secondaryClass"
          [disabled]="exportPending() !== null"
          (click)="exportRecord('json')"
        >
          @if (exportPending() === 'json') {
            <span [class]="spinnerClass" aria-hidden="true"></span>{{ text.pending }}
          } @else {
            {{ exportText.json }}
          }
        </button>
        <button
          type="button"
          cdkFocusInitial
          data-testid="export-pdf"
          [class]="primaryClass"
          [disabled]="exportPending() !== null"
          (click)="exportRecord('pdf')"
        >
          @if (exportPending() === 'pdf') {
            <span [class]="spinnerClass" aria-hidden="true"></span>{{ text.pending }}
          } @else {
            {{ exportText.pdf }}
          }
        </button>
      </div>
    </mc-modal-dialog>

    <mc-modal-dialog
      [open]="pendingAction() !== null"
      [heading]="actionHeading()"
      dialogRole="alertdialog"
      [dismissible]="!actionPending()"
      (dismissed)="cancelAction()"
    >
      <p body data-testid="action-body">{{ actionBody() }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          cdkFocusInitial
          data-testid="action-cancel"
          [class]="secondaryClass"
          [disabled]="actionPending()"
          (click)="cancelAction()"
        >
          {{ text.cancel }}
        </button>
        <button
          type="button"
          data-testid="action-confirm"
          [class]="pendingAction() === 'archive' ? dangerClass : primaryClass"
          [disabled]="actionPending()"
          (click)="confirmAction()"
        >
          @if (actionPending()) {
            <span [class]="spinnerClass" aria-hidden="true"></span>{{ text.pending }}
          } @else {
            {{ actionLabel() }}
          }
        </button>
      </div>
    </mc-modal-dialog>

    <mc-modal-dialog
      [open]="candidates().length > 0"
      [heading]="cinBlocked() ? dup.cinHeading : dup.heading"
      dialogRole="alertdialog"
      [wide]="true"
      [dismissible]="true"
      (dismissed)="cancelDuplicates()"
    >
      <p body data-testid="duplicates-intro">
        {{ cinBlocked() ? dup.cinIntro : dup.intro(candidates().length) }}
      </p>
      <div class="flex flex-col gap-4">
        <ul
          class="flex flex-col divide-y divide-border rounded-card border border-border"
          [attr.aria-label]="dup.listLabel"
          data-testid="duplicate-candidates"
        >
          @for (candidate of candidates(); track candidate.patient.id) {
            <li
              class="flex flex-wrap items-center gap-3 px-4 py-3"
              data-testid="duplicate-candidate"
            >
              <div class="flex min-w-0 flex-1 flex-col">
                <span class="font-semibold text-text"
                  >{{ candidateName(candidate) }}
                  <span class="font-normal tabular-nums text-text-muted">{{
                    candidate.patient.file_number
                  }}</span></span
                >
                <span class="text-13 text-text-muted">{{ candidateBorn(candidate) }}</span>
                <span class="text-12 font-semibold text-warning">{{
                  dup.match[candidate.match]
                }}</span>
              </div>
              <a
                data-testid="duplicate-open"
                [routerLink]="keptUrl(candidate.patient.id)"
                [attr.aria-label]="
                  dup.openNamed(candidateName(candidate), candidate.patient.file_number)
                "
                [class]="secondaryClass"
                (click)="cancelDuplicates()"
                >{{ dup.open }}</a
              >
            </li>
          }
        </ul>
        @if (!cinBlocked()) {
          <mc-form-field
            fieldId="patient-justification"
            [label]="dup.justification"
            [hint]="dup.justificationHint"
            [error]="justificationError()"
          >
            <textarea
              #justificationInput
              id="patient-justification"
              data-testid="duplicate-justification"
              [maxLength]="justificationMax"
              [class]="textareaClass"
              [formControl]="justification"
              [attr.aria-invalid]="!!justificationError()"
              [attr.aria-describedby]="
                describedBy('patient-justification', true, justificationError())
              "
            ></textarea>
          </mc-form-field>
        }
        <div class="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            cdkFocusInitial
            data-testid="duplicate-edit"
            [class]="secondaryClass"
            (click)="cancelDuplicates()"
          >
            {{ dup.edit }}
          </button>
          @if (!cinBlocked()) {
            <button
              type="button"
              data-testid="duplicate-create"
              [class]="primaryClass"
              (click)="createAnyway()"
            >
              {{ dup.createAnyway }}
            </button>
          }
        </div>
      </div>
    </mc-modal-dialog>
  `,
})
export class PatientFormPage implements HasUnsavedChanges {
  /** Route parameter (withComponentInputBinding); absent on `/apps/patients/new`. */
  readonly id = input<string | undefined>(undefined);

  protected readonly text = fr.pages.patients;
  protected readonly dup = fr.pages.patients.duplicates;
  protected readonly labels = fr.pages.patients.fields;
  protected readonly appLabel = fr.apps.patients;
  protected readonly mergedLabel = PATIENT_STATUSES.merged.label;
  protected readonly patientsUrl = PATIENTS_URL;
  protected readonly mergeUrl = MERGE_PATIENTS_URL;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly textareaClass = TEXTAREA_CLASS;
  protected readonly checkboxClass = CHECKBOX_CLASS;
  protected readonly linkClass = LINK_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly columnsClass = FORM_COLUMNS_CLASS;
  protected readonly withChatterClass = FORM_WITH_CHATTER_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly statusOptions = STATUS_OPTIONS;
  protected readonly sexes: readonly SexEnum[] = ['F', 'M'];
  protected readonly coverages = COVERAGE_ORGANISM_ENUM;
  protected readonly identityFields = IDENTITY_FIELDS;
  protected readonly contactFields = CONTACT_FIELDS;
  protected readonly registrationField: TextFieldConfig = {
    name: 'registration_number',
    type: 'text',
  };
  protected readonly justificationMax = JUSTIFICATION_MAX_LENGTH;
  protected readonly sexName = sexLabel;
  protected readonly phone = formatPhone;
  protected readonly coverageName = coverageLabel;
  protected readonly keptUrl = (id: string): string => patientUrl({ id });
  protected readonly recordText = fr.pages.patients.record;
  protected readonly exportText = fr.pages.patients.record.export;
  /** EF-33: a consultation without appointment, from the record (doctor only). */
  protected readonly newConsultationUrl = NEW_CONSULTATION_URL;

  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);
  private readonly injector = inject(Injector);
  private readonly auth = inject(AuthService);
  private readonly view = viewChild.required(FormView);
  private readonly justificationInput =
    viewChild<ElementRef<HTMLTextAreaElement>>('justificationInput');

  protected readonly compareFields: CompareFields = {
    last_name: this.labels.last_name,
    first_name: this.labels.first_name,
    sex: this.labels.sex,
    birth_date: this.labels.birth_date,
    phone: this.labels.phone,
    cin: this.labels.cin,
    email: this.labels.email,
    address: this.labels.address,
    city: this.labels.city,
    emergency_contact_name: this.labels.emergency_contact_name,
    emergency_contact_phone: this.labels.emergency_contact_phone,
    coverage_organism: this.labels.coverage_organism,
    registration_number: this.labels.registration_number,
    is_ald: this.labels.is_ald,
    reminder_consent: this.labels.reminder_consent,
  };

  protected readonly form = inject(FormBuilder).nonNullable.group({
    last_name: ['', [Validators.required, Validators.maxLength(NAME_MAX_LENGTH)]],
    first_name: ['', [Validators.required, Validators.maxLength(NAME_MAX_LENGTH)]],
    sex: ['' as SexEnum | '', Validators.required],
    birth_date: ['', [Validators.required, birthDateValidator()]],
    phone: ['', [Validators.required, phoneValidator]],
    cin: ['', cinValidator],
    email: ['', Validators.email],
    address: [''],
    city: [''],
    emergency_contact_name: [''],
    emergency_contact_phone: ['', phoneValidator],
    coverage_organism: ['NONE' as CoverageOrganismEnum],
    registration_number: [''],
    is_ald: [false],
    reminder_consent: [false],
  });
  protected readonly justification = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(JUSTIFICATION_MAX_LENGTH)],
  });

  protected readonly isNew = computed(() => !this.id());
  protected readonly record = signal<Patient | null>(null);
  protected readonly loading = signal(false);
  protected readonly loadError = signal(false);
  private readonly counts = signal<PatientCounts | null>(null);
  private readonly kept = signal<Patient | null>(null);

  protected readonly editable = computed(() => {
    const patient = this.record();
    return this.isNew() || patient?.status === 'active';
  });
  protected readonly recordName = computed(() => {
    const patient = this.record();
    return patient ? patientName(patient) : this.text.newPatientTitle;
  });
  protected readonly avatar = computed(() => initials(this.recordName()));
  /** Clinical tabs, allergies and export are the doctor's (RG-30, D-11, D-15). */
  protected readonly isDoctor = computed(() => hasRole(this.auth.user()?.roles, 'MEDECIN'));
  /** « Factures » tab: roles that see invoices (billing.view, D-50, D-54). */
  protected readonly seesInvoices = computed(() => typeof this.record()?.balance_due === 'string');
  protected readonly canInvoice = computed(() => canManageBilling(this.auth.user()?.roles));
  protected readonly coverageChips = computed(() => {
    const patient = this.record();
    if (!patient) return [];
    const chips = [{ label: coverageLabel(patient.coverage_organism), warning: false }];
    if (patient.is_ald) chips.push({ label: this.text.ald, warning: true });
    return chips;
  });

  /** Medical record of the file (doctor only): lists of the Dossier tab, allergy chips. */
  protected readonly medicalRecord = signal<MedicalRecord | null>(null);
  protected readonly medicalError = signal(false);
  private medicalFor: string | null = null;
  protected readonly allergyChips = computed(() => {
    const medical = this.medicalRecord();
    return this.isDoctor() && medical ? allergyChips(medical.allergies) : null;
  });
  /** EF-18 next appointment; undefined while unknown (not shown). */
  protected readonly nextAppointment = signal<string | null | undefined>(undefined);
  protected readonly exportOpen = signal(false);
  protected readonly exportPending = signal<'pdf' | 'json' | null>(null);
  protected readonly identityLine = computed(() => {
    const patient = this.record();
    return patient ? this.text.identityLine(sexLabel(patient.sex), ageLabel(patient.age)) : '';
  });
  protected readonly activeRecord = computed(() => {
    const patient = this.record();
    return patient?.status === 'active' ? patient : null;
  });
  protected readonly statusRecord = computed(() => {
    const patient = this.record();
    return patient && patient.status !== 'merged' ? patient : null;
  });
  protected readonly allowed = computed(() => {
    const patient = this.record();
    return patient ? allowedStatuses(patient) : [];
  });
  protected readonly counters = computed(() => {
    const patient = this.record();
    const counts = this.counts();
    return patient && counts ? patientCounters(patient, counts) : [];
  });
  protected readonly keptLabel = computed(() => {
    const kept = this.kept();
    return kept ? this.text.mergedInto(kept.file_number) : this.text.openKept;
  });
  protected readonly chatterSource = computed<ChatterSource | null>(() => {
    const patient = this.record();
    if (!patient) return null;
    const id = patient.id;
    return {
      load: (cursor) =>
        from(
          this.api.invoke(
            chatterPatientFeed,
            cursor ? { object_id: id, cursor } : { object_id: id },
            silentErrors(),
          ),
        ),
      addNote: (text) =>
        from(
          this.api.invoke(chatterPatientAddNote, { object_id: id, body: { text } }, silentErrors()),
        ),
    };
  });

  protected readonly pendingAction = signal<PatientAction | null>(null);
  protected readonly actionPending = signal(false);
  protected readonly actionHeading = computed(() => {
    const action = this.pendingAction();
    return action ? this.text.confirm[action].heading(this.recordName()) : '';
  });
  protected readonly actionBody = computed(() => {
    const action = this.pendingAction();
    const patient = this.record();
    return action && patient
      ? this.text.confirm[action].body(this.recordName(), patient.file_number)
      : '';
  });
  protected readonly actionLabel = computed(() => {
    const action = this.pendingAction();
    return action ? this.text.actions[action] : '';
  });

  /** Duplicate dialog (EF-13): the candidates, and the pending save waiting on the answer. */
  protected readonly candidates = signal<readonly DuplicateCandidate[]>([]);
  protected readonly cinBlocked = computed(() =>
    this.candidates().some((candidate) => candidate.match === 'cin'),
  );
  private duplicateAnswer: {
    resolve: (justification: string) => void;
    reject: (reason: unknown) => void;
  } | null = null;

  /** Answers of older loads (the id changed meanwhile) are ignored. */
  private loadToken = 0;

  constructor() {
    effect(() => {
      const id = this.id();
      if (id) {
        untracked(() => void this.load(true));
      }
    });
  }

  canLeave(): boolean | Promise<boolean> {
    return this.view().canLeave();
  }

  protected fieldLabel(field: TextFieldConfig): string {
    return this.labels[field.name];
  }

  protected control(field: TextFieldConfig): FormControl<string> {
    return this.form.controls[field.name];
  }

  protected error(name: FieldName): string | null {
    return controlError(this.form.controls[name]);
  }

  protected justificationError(): string | null {
    const control = this.justification;
    if (control.touched && control.hasError('required')) {
      return this.dup.justificationRequired;
    }
    return controlError(control);
  }

  protected candidateName(candidate: DuplicateCandidate): string {
    return patientName(candidate.patient);
  }

  protected candidateBorn(candidate: DuplicateCandidate): string {
    return this.dup.born(formatDate(candidate.patient.birth_date), ageLabel(candidate.patient.age));
  }

  /** Loads the file; `resetForm` false keeps changes typed meanwhile. */
  async load(resetForm: boolean): Promise<void> {
    const id = this.id();
    if (!id) {
      return;
    }
    const token = ++this.loadToken;
    this.loading.set(this.record() === null || resetForm);
    this.loadError.set(false);
    try {
      const patient = await this.api.invoke(patientsRetrieve, { id }, silentErrors());
      if (token === this.loadToken) {
        this.setRecord(patient, resetForm || !this.form.dirty);
        void this.loadCounts(patient, token);
        void this.loadKept(patient, token);
        void this.loadNextAppointment(patient, token);
        if (this.isDoctor() && this.medicalFor !== patient.id) {
          void this.loadMedicalRecord();
        }
      }
    } catch (error: unknown) {
      if (token !== this.loadToken) {
        return;
      }
      const apiError = asApiError(error);
      if (apiError.status === 404) {
        void this.router.navigateByUrl('/404', { skipLocationChange: true });
      } else if (apiError.status === 403) {
        void this.router.navigateByUrl('/403', { skipLocationChange: true });
      } else if (apiError.status !== 401) {
        this.loadError.set(true);
      }
    } finally {
      if (token === this.loadToken) {
        this.loading.set(false);
      }
    }
  }

  /** Smart counters (EF-18): a failure leaves them out, the file itself stays usable. */
  private async loadCounts(patient: Patient, token: number): Promise<void> {
    try {
      const counts = await this.api.invoke(patientsCounts, { id: patient.id }, silentErrors());
      if (token === this.loadToken) this.counts.set(counts);
    } catch {
      if (token === this.loadToken) this.counts.set(null);
    }
  }

  /** Refreshes the smart counters (a document was added). */
  protected refreshCounts(): void {
    const patient = this.record();
    if (patient) void this.loadCounts(patient, this.loadToken);
  }

  /**
   * Medical record (EF-19 → EF-21; doctor only, RG-30). Opening it is audited by the API, so
   * it is read once per file; saves and archives update this copy.
   */
  async loadMedicalRecord(): Promise<void> {
    const id = this.id();
    if (!id) return;
    this.medicalFor = id;
    this.medicalRecord.set(null);
    this.medicalError.set(false);
    try {
      const medical = await this.api.invoke(patientsRecord, { patient_id: id }, silentErrors());
      if (this.medicalFor === id) this.medicalRecord.set(medical);
    } catch (error: unknown) {
      if (this.medicalFor === id && asApiError(error).status !== 401) {
        this.medicalError.set(true);
      }
    }
  }

  protected onEntryChanged(change: { kind: EntryKind; entry: RecordEntry }): void {
    const medical = this.medicalRecord();
    if (medical) this.medicalRecord.set(withEntry(medical, change.kind, change.entry));
  }

  /** EF-18: the next planned or confirmed appointment; a failure leaves the line out. */
  private async loadNextAppointment(patient: Patient, token: number): Promise<void> {
    try {
      const page = await this.api.invoke(
        appointmentsList,
        { patient: patient.id, date_from: todayIso(), status: ['scheduled', 'confirmed'] },
        silentErrors(),
      );
      if (token !== this.loadToken) return;
      const now = Date.now();
      const next = page.results
        .filter((appointment) => new Date(appointment.start).getTime() >= now)
        .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime())[0];
      this.nextAppointment.set(
        next ? this.text.nextAppointmentAt(formatDate(next.start), formatTime(next.start)) : null,
      );
    } catch {
      if (token === this.loadToken) this.nextAppointment.set(undefined);
    }
  }

  protected closeExport(): void {
    if (this.exportPending() === null) this.exportOpen.set(false);
  }

  /** Record export (D-15, loi 09-08): PDF summary or JSON data, audited by the API. */
  protected async exportRecord(format: 'pdf' | 'json'): Promise<void> {
    const patient = this.record();
    if (!patient || this.exportPending() !== null) return;
    this.exportPending.set(format);
    const name = `dossier-${patient.file_number}.${format}`;
    try {
      if (format === 'pdf') {
        const pdf = await this.api.invoke(
          patientsExportRecordPdf,
          { patient_id: patient.id, format: 'pdf' },
          silentErrors(),
        );
        saveBlob(pdf, name);
      } else {
        const data = await this.api.invoke(
          patientsExportRecord,
          { patient_id: patient.id },
          silentErrors(),
        );
        saveBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), name);
      }
      this.notifications.success(this.exportText.done(this.recordName()));
      this.exportPending.set(null);
      this.exportOpen.set(false);
    } catch (error: unknown) {
      this.exportPending.set(null);
      const apiError = asApiError(error);
      if (apiError.status !== 401) this.notifications.error(apiError.message);
    }
  }

  /** File number of the kept file of a merged one (EF-16), for the link text. */
  private async loadKept(patient: Patient, token: number): Promise<void> {
    this.kept.set(null);
    if (!patient.merged_into) return;
    try {
      const kept = await this.api.invoke(
        patientsRetrieve,
        { id: patient.merged_into },
        silentErrors(),
      );
      if (token === this.loadToken) this.kept.set(kept);
    } catch {
      // The link still opens the kept file, with a generic label.
    }
  }

  private setRecord(patient: Patient, resetForm: boolean): void {
    this.record.set(patient);
    if (resetForm) {
      this.form.reset(this.formValueOf(patient));
    }
    if (patient.status === 'active') {
      this.form.enable({ emitEvent: false });
    } else {
      this.form.disable({ emitEvent: false });
    }
  }

  private formValueOf(patient: Patient): PatientFormValue {
    return {
      last_name: patient.last_name,
      first_name: patient.first_name,
      sex: patient.sex,
      birth_date: patient.birth_date,
      phone: patient.phone,
      cin: patient.cin ?? '',
      email: patient.email,
      address: patient.address,
      city: patient.city,
      emergency_contact_name: patient.emergency_contact_name,
      emergency_contact_phone: patient.emergency_contact_phone,
      coverage_organism: patient.coverage_organism,
      registration_number: patient.registration_number,
      is_ald: patient.is_ald,
      reminder_consent: patient.reminder_consent,
    };
  }

  protected readonly save = (value: PatientFormValue): Promise<Patient> => {
    const patient = this.record();
    const body = toBody(value);
    if (patient) {
      return this.api.invoke(
        patientsPartialUpdate,
        { id: patient.id, body: { ...body, version: patient.version } },
        silentErrors(),
      );
    }
    return this.createWithDuplicateCheck(body);
  };

  /**
   * EF-13 / RG-05: the files close to the identity are listed before anything is saved.
   * The API checks again at creation; a file saved meanwhile (`duplicate_suspected`)
   * reopens the dialog with its candidates.
   */
  private async createWithDuplicateCheck(body: PatientBody): Promise<Patient> {
    const check = await this.api.invoke(
      patientsDuplicateCheck,
      {
        body: {
          last_name: body.last_name,
          first_name: body.first_name,
          birth_date: body.birth_date,
          cin: body.cin ?? null,
        },
      },
      silentErrors(),
    );
    const justification =
      check.candidates.length > 0 ? await this.askDuplicates(check.candidates) : '';
    try {
      return await this.create(body, justification);
    } catch (error: unknown) {
      const apiError = asApiError(error);
      const candidates = apiError.extra['candidates'];
      if (apiError.code === 'duplicate_suspected' && isCandidateList(candidates)) {
        return this.create(body, await this.askDuplicates(candidates));
      }
      throw error;
    }
  }

  private create(body: PatientBody, justification: string): Promise<Patient> {
    return this.api.invoke(
      patientsCreate,
      { body: justification ? { ...body, duplicate_justification: justification } : body },
      silentErrors(),
    );
  }

  /** Opens the duplicate dialog; resolves with the justification, or SAVE_CANCELLED. */
  private askDuplicates(candidates: readonly DuplicateCandidate[]): Promise<string> {
    this.justification.reset('');
    this.candidates.set(candidates);
    return new Promise<string>((resolve, reject) => {
      this.duplicateAnswer = { resolve, reject };
    });
  }

  protected cancelDuplicates(): void {
    const answer = this.duplicateAnswer;
    this.duplicateAnswer = null;
    this.candidates.set([]);
    answer?.reject(SAVE_CANCELLED);
  }

  /** « Créer quand même »: only with a justification (RG-05), audited by the API. */
  protected createAnyway(): void {
    const value = this.justification.value.trim();
    if (!value || this.justification.invalid) {
      this.justification.markAsTouched();
      afterNextRender(() => this.justificationInput()?.nativeElement.focus(), {
        injector: this.injector,
      });
      return;
    }
    const answer = this.duplicateAnswer;
    this.duplicateAnswer = null;
    this.candidates.set([]);
    answer?.resolve(value);
  }

  protected readonly savedMessage = (result: unknown): string => {
    const patient = result as Patient;
    return this.isNew()
      ? this.text.created(patientName(patient), patient.file_number)
      : this.text.saved(patientName(patient));
  };

  protected readonly fetchLatest: FormLatest = () => {
    const id = this.id() ?? '';
    return this.api
      .invoke(patientsRetrieve, { id }, silentErrors())
      .then((patient) => ({ ...this.formValueOf(patient) }));
  };

  protected onSaved(result: unknown): void {
    const patient = result as Patient;
    if (this.isNew()) {
      void this.router.navigateByUrl(patientUrl(patient), { replaceUrl: true });
    } else {
      this.setRecord(patient, true);
    }
  }

  protected onStatusChange(status: string): void {
    const patient = this.record();
    const action = patient ? actionFor(patient.status, status) : null;
    if (action) {
      this.pendingAction.set(action);
    }
  }

  protected cancelAction(): void {
    if (!this.actionPending()) {
      this.pendingAction.set(null);
    }
  }

  /** Archive or restore (EF-17, RG-27), version-checked (RG-26). */
  protected async confirmAction(): Promise<void> {
    const action = this.pendingAction();
    const patient = this.record();
    if (!action || !patient || this.actionPending()) {
      return;
    }
    this.actionPending.set(true);
    try {
      const updated = await this.api.invoke(
        ACTION_CALLS[action],
        { id: patient.id, body: { version: patient.version } },
        silentErrors(),
      );
      this.setRecord(updated, true);
      this.notifications.success(this.text.done[action](this.recordName()));
    } catch (error: unknown) {
      const apiError = asApiError(error);
      if (apiError.status !== 401) {
        this.notifications.error(apiError.message);
        if (apiError.status === 409) {
          void this.load(false);
        }
      }
    } finally {
      this.actionPending.set(false);
      this.pendingAction.set(null);
    }
  }
}
