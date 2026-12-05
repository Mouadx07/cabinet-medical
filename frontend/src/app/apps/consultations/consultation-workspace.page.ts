import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnDestroy,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { LucideLock, LucideRotateCw, LucideTriangleAlert } from '@lucide/angular';

import { Api } from '../../core/api/api';
import {
  consultationsAmendmentsCreate,
  consultationsFinalize,
  consultationsFinalizeAndInvoice,
  consultationsPartialUpdate,
  consultationsRetrieve,
  patientsRecord,
  patientsRetrieve,
  patientsVitals,
  prescriptionsCreate,
} from '../../core/api/functions';
import { BloodPressure } from '../../core/api/models/blood-pressure';
import { Consultation } from '../../core/api/models/consultation';
import { MedicalRecord } from '../../core/api/models/medical-record';
import { Patient } from '../../core/api/models/patient';
import { AuthService } from '../../core/auth/auth.service';
import { SERVER_ERROR_KEY, applyServerErrors } from '../../core/forms/apply-server-errors';
import { asApiError } from '../../core/http/api-error';
import { keepAlive, silentErrors } from '../../core/http/http-context';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import {
  DANGER_BUTTON_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../ui/buttons/button-classes';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import { formatDate, formatPhone, formatTime } from '../../ui/format/format';
import { Autosave } from '../../ui/form-view/autosave';
import { SaveIndicator } from '../../ui/form-view/save-indicator';
import {
  StaleVersion,
  StaleVersionDialog,
  staleVersionOf,
} from '../../ui/form-view/stale-version-dialog';
import { StatusStepper } from '../../ui/form-view/status-stepper';
import { HasUnsavedChanges } from '../../ui/form-view/unsaved-changes.guard';
import { FormField, INPUT_CLASS, controlError, describedBy } from '../../ui/forms/form-field';
import { initials } from '../../ui/list-view/list-view.model';
import { PatientIdentityBar } from '../../ui/patient-identity-bar/patient-identity-bar';
import { SKELETON_DELAY_MS } from '../../ui/states/loading';
import { VitalTrend } from '../../ui/vital-trend/vital-trend';
import { sameValue } from '../../ui/form-view/form-view.model';
import { ageLabel, coverageLabel, patientName, sexLabel } from '../patients/patients.model';
import { SYSTOLIC_ALERT, allergyChips } from '../patients/record/patient-record.model';
import {
  ConsultationFormValue,
  TEXT_FIELDS,
  TextField,
  VITAL_FIELDS,
  VitalField,
  WAITING_ROOM_URL,
  abnormalVitals,
  agoLabel,
  bloodPressureValidator,
  bmiPreview,
  draftChanges,
  earlierReadings,
  formValueOf,
  systolicPoints,
  toPatch,
  vitalValidator,
} from './consultations.model';
import { ConsultationDocuments } from '../prescriptions/consultation-documents';
import { prescriptionUrl } from '../prescriptions/prescriptions.model';
import { AcceptedSection, AiDraftPanel } from './ai/ai-draft-panel';
import { DictationButton } from './ai/dictation-button';
import { PatientSummaryPanel } from './ai/patient-summary-panel';
import { DEFAULT_DICTATION_FIELD, insertAt, isDictationField } from './ai/dictation.model';
import {
  ConsultationDraftValue,
  aiSectionsOf,
  draftValueOf,
  notesFromForm,
} from './ai/soap-draft.model';

const text = fr.pages.consultations;

/** The vitals of the grid after the blood pressure pair, in the mockup's order. */
const GRID_VITALS: readonly VitalField[] = [
  'heart_rate',
  'temperature',
  'spo2',
  'weight',
  'height',
  'glycemia',
];

const VITAL_LABELS: Readonly<Record<VitalField, string>> = {
  systolic: text.vitals.systolic,
  diastolic: text.vitals.diastolic,
  heart_rate: text.vitals.heartRate,
  temperature: text.vitals.temperature,
  spo2: text.vitals.spo2,
  weight: text.vitals.weight,
  height: text.vitals.height,
  glycemia: text.vitals.glycemia,
};

const TEXT_LABELS: Readonly<Record<TextField, string>> = {
  visit_reason: text.notes.visitReason,
  anamnesis: text.notes.anamnesis,
  examination: text.notes.examination,
  diagnosis: text.notes.diagnosis,
  icd10_code: text.notes.icd10,
  plan: text.notes.plan,
};

/** Text sections written on several lines (the others are one-line inputs). */
const LONG_TEXT = new Set<TextField>(['anamnesis', 'examination', 'plan']);

const STEPS = [
  { value: 'draft', label: text.statuses.draft },
  { value: 'finalized', label: text.statuses.finalized },
];

type ConsultationForm = FormGroup<Record<VitalField | TextField, FormControl<string>>>;

function buildForm(): ConsultationForm {
  const controls = {} as Record<VitalField | TextField, FormControl<string>>;
  for (const field of VITAL_FIELDS) {
    controls[field] = new FormControl('', {
      nonNullable: true,
      validators: [vitalValidator(field)],
    });
  }
  for (const field of TEXT_FIELDS) {
    controls[field] = new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(field === 'icd10_code' ? 10 : 10_000)],
    });
  }
  return new FormGroup(controls, { validators: [bloodPressureValidator] });
}

/**
 * Consultation workspace (EF-33 → EF-37, cahier §9.3 « Espace consultation », D-42):
 * identity bar with the allergies (always in view) and the Brouillon → Finalisée stepper;
 * left the vitals (live RG-15 checks, abnormal values highlighted, BMI, blood-pressure trend
 * with its 140 threshold) and the doctor's notes (EF-34 sections); right, for the author's
 * draft, the record summary (IA-F3, T-52, read only), then the AI assistant panel (T-35): an accepted section replaces its field's text and tags it « Issu d'un
 * brouillon IA » (`ai_sections`, RG-19, D-51), saved by the autosave like any edit; the
 * consultation stays a draft until the doctor finalizes it (§7.2 step 7, IA-03). The draft autosaves every 10 s (EF-36), also when the tab is hidden
 * or closed (keepalive request), and before leaving. « Finaliser » asks for confirmation,
 * then the consultation is locked; corrections are amendments below it (RG-16). Only the
 * author edits, finalizes and amends (§3.2); anyone else sees it read-only.
 */
@Component({
  selector: 'mc-consultation-workspace-page',
  imports: [
    AiDraftPanel,
    ConsultationDocuments,
    DictationButton,
    FormField,
    LucideLock,
    LucideRotateCw,
    LucideTriangleAlert,
    ModalDialog,
    NgTemplateOutlet,
    PatientIdentityBar,
    PatientSummaryPanel,
    ReactiveFormsModule,
    RouterLink,
    SaveIndicator,
    StaleVersionDialog,
    StatusStepper,
    VitalTrend,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex flex-1 flex-col gap-4 px-4 py-5 md:px-6',
    '(window:beforeunload)': 'onBeforeUnload($event)',
    '(window:pagehide)': 'saveOnHide()',
    '(document:visibilitychange)': 'onVisibilityChange()',
  },
  template: `
    @if (loadError()) {
      <div
        role="alert"
        data-testid="workspace-error"
        class="mx-auto w-full max-w-[640px] rounded-panel border border-border bg-surface px-6 py-12 text-center"
      >
        <div
          class="mx-auto mb-3 flex size-12 items-center justify-center rounded-card bg-danger-tint text-danger"
          aria-hidden="true"
        >
          <svg lucideTriangleAlert [size]="22"></svg>
        </div>
        <p class="text-15 font-semibold text-text">{{ text.loadError }}</p>
        <p class="mt-1 text-sm text-text-muted">{{ formText.errorBody }}</p>
        <button
          type="button"
          data-testid="retry"
          [class]="secondaryClass + ' mt-5'"
          (click)="load()"
        >
          <svg lucideRotateCw [size]="14" aria-hidden="true"></svg>{{ formText.retry }}
        </button>
      </div>
    } @else if (!ready()) {
      <div role="status" aria-busy="true" [attr.aria-label]="formText.loading">
        @if (showSkeleton()) {
          <div data-testid="workspace-skeleton" class="flex flex-col gap-4">
            <span class="block h-20 animate-pulse rounded-panel bg-surface-muted"></span>
            <div class="grid gap-4 lg:grid-cols-2">
              <span class="block h-72 animate-pulse rounded-panel bg-surface-muted"></span>
              <span class="block h-72 animate-pulse rounded-panel bg-surface-muted"></span>
            </div>
          </div>
        }
      </div>
    }

    @if (ready() && consultation(); as current) {
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <nav
          [attr.aria-label]="breadcrumbLabel"
          class="flex items-center gap-2 text-13 text-text-muted"
        >
          <a [routerLink]="roomUrl" class="hover:text-text hover:underline">{{
            text.breadcrumbRoom
          }}</a>
          <span aria-hidden="true">›</span>
          <span class="font-semibold text-text" data-testid="consultation-title">{{
            heading()
          }}</span>
        </nav>
        @if (editable()) {
          <mc-save-indicator
            class="ms-auto"
            [status]="autosave()?.status() ?? 'idle'"
            [savedAt]="autosave()?.savedAt() ?? null"
            [dirty]="unsaved()"
            (retry)="saveNow()"
          />
        }
      </div>

      @if (patient(); as person) {
        <mc-patient-identity-bar
          [name]="patientLabel()"
          [initials]="avatar()"
          [identityLine]="identityLine()"
          [cin]="person.cin ? patientText.cinLine(person.cin) : ''"
          [fileNumber]="person.file_number"
          [phone]="phone(person.phone)"
          [coverageChips]="coverageChips()"
          [allergies]="allergies()"
          [allergiesUnavailable]="medicalError()"
        >
          <mc-status-stepper [label]="text.statusLabel" [steps]="steps" [value]="current.status" />
          @if (isAuthor()) {
            <button
              type="button"
              data-testid="prescribe"
              [class]="secondaryClass"
              [disabled]="prescribing()"
              (click)="prescribe()"
            >
              @if (prescribing()) {
                <span [class]="spinnerClass" aria-hidden="true"></span
                >{{ prescriptionText.section.prescribing }}
              } @else {
                {{ prescriptionText.section.prescribe }}
              }
            </button>
          }
          @if (canFinalize()) {
            <button
              type="button"
              data-testid="finish-and-invoice"
              [class]="secondaryClass"
              [disabled]="finalizing()"
              (click)="askFinalize('invoice')"
            >
              {{ text.finishAndInvoice.action }}
            </button>
            <button
              type="button"
              data-testid="finalize"
              [class]="primaryClass"
              [disabled]="finalizing()"
              (click)="askFinalize('finalize')"
            >
              {{ text.finalize.action }}
            </button>
          }
        </mc-patient-identity-bar>
      }

      @if (current.status === 'finalized') {
        <p
          role="status"
          data-testid="finalized-banner"
          class="flex items-center gap-2 rounded-control bg-surface-muted px-4 py-3 text-sm text-text"
        >
          <svg lucideLock [size]="15" aria-hidden="true"></svg>
          {{ finalizedLine() }}
        </p>
      } @else if (!isAuthor()) {
        <p
          role="status"
          data-testid="read-only-banner"
          class="rounded-control bg-info-tint px-4 py-3 text-sm text-text"
        >
          {{ text.readOnlyOther(current.doctor_name) }}
        </p>
      }

      <div class="grid items-start gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <form
          novalidate
          data-testid="consultation-form"
          class="flex min-w-0 flex-col gap-4"
          [formGroup]="form"
          (submit)="$event.preventDefault()"
        >
          <section
            data-testid="vitals"
            aria-labelledby="vitals-heading"
            class="flex flex-col gap-4 rounded-panel border border-border bg-surface px-5 py-4"
          >
            <h2 id="vitals-heading" class="text-15 font-bold">{{ text.vitals.heading }}</h2>
            <div class="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-4">
              <fieldset
                class="col-span-2 min-w-0"
                [attr.aria-describedby]="bpError() ? 'bp-error' : null"
              >
                <legend class="mb-1 block text-sm font-medium text-text">
                  {{ text.vitals.bp }}
                </legend>
                <div class="flex items-center gap-2">
                  <ng-container
                    [ngTemplateOutlet]="vitalInput"
                    [ngTemplateOutletContext]="{ field: 'systolic', hidden: true }"
                  />
                  <span aria-hidden="true" class="text-text-muted">/</span>
                  <ng-container
                    [ngTemplateOutlet]="vitalInput"
                    [ngTemplateOutletContext]="{ field: 'diastolic', hidden: true }"
                  />
                </div>
                @for (field of bpFields; track field) {
                  @if (errorOf(field); as message) {
                    <p
                      [id]="'vital-' + field + '-error'"
                      class="mt-1 text-xs font-medium text-danger"
                    >
                      {{ labels[field] }} : {{ message }}
                    </p>
                  }
                }
                @if (bpError(); as message) {
                  <p
                    id="bp-error"
                    data-testid="bp-error"
                    class="mt-1 text-xs font-medium text-danger"
                  >
                    {{ message }}
                  </p>
                }
              </fieldset>
              @for (field of gridVitals; track field) {
                <mc-form-field
                  [fieldId]="'vital-' + field"
                  [label]="labels[field]"
                  [error]="errorOf(field)"
                  [hint]="isAbnormal(field) ? text.vitals.abnormal : null"
                >
                  <ng-container
                    [ngTemplateOutlet]="vitalInput"
                    [ngTemplateOutletContext]="{ field, hidden: false }"
                  />
                </mc-form-field>
                @if (field === 'height') {
                  <mc-form-field fieldId="vital-bmi" [label]="text.vitals.bmi">
                    <input
                      id="vital-bmi"
                      data-testid="vital-bmi"
                      readonly
                      [class]="inputClass + ' tabular-nums'"
                      [value]="bmi()"
                    />
                  </mc-form-field>
                }
              }
            </div>
            @if (alertLine(); as line) {
              <p
                id="vitals-alert"
                data-testid="vitals-alert"
                class="rounded-control bg-warning-tint px-3 py-2 text-13 font-medium text-warning"
              >
                {{ line }}
              </p>
            }
            <mc-vital-trend
              data-testid="bp-trend"
              [heading]="recordVitals.bpHeading"
              [seriesLabel]="recordVitals.bpSeriesLabel"
              unit="mmHg"
              [points]="trendPoints()"
              [display]="bpDisplay()"
              [threshold]="systolicAlert"
              [abnormal]="bpAbnormal()"
            />
          </section>

          <section
            data-testid="notes"
            aria-labelledby="notes-heading"
            class="flex flex-col gap-4 rounded-panel border border-border bg-surface px-5 py-4"
          >
            <div class="flex flex-wrap items-center gap-2">
              <h2 id="notes-heading" class="text-15 font-bold">{{ text.notes.heading }}</h2>
              @if (editable()) {
                <mc-dictation-button
                  [consultationId]="current.id"
                  [targetLabel]="textLabels[dictationField()]"
                  (transcribed)="insertDictation($event)"
                />
              }
            </div>
            <div class="grid gap-x-4 gap-y-3 md:grid-cols-2">
              @for (field of textFields; track field) {
                <mc-form-field
                  [class]="isLong(field) || field === 'visit_reason' ? 'md:col-span-2' : ''"
                  [fieldId]="'note-' + field"
                  [label]="textLabels[field]"
                  [hint]="field === 'icd10_code' ? text.notes.icd10Hint : null"
                  [error]="errorOf(field)"
                  [tag]="isAiTagged(field) ? text.ai.tag : null"
                >
                  @if (isLong(field)) {
                    <textarea
                      rows="4"
                      [id]="'note-' + field"
                      [attr.data-testid]="'note-' + field"
                      [formControlName]="field"
                      [readOnly]="!editable()"
                      [attr.aria-invalid]="!!errorOf(field)"
                      [attr.aria-describedby]="noteDescribedBy(field)"
                      class="block min-h-24 w-full resize-y rounded-control border border-border-strong bg-surface px-3 py-2 text-sm text-text aria-[invalid=true]:border-danger read-only:bg-surface-muted"
                      (input)="onEdit()"
                      (focus)="rememberCursor(field)"
                      (blur)="touch(field)"
                    ></textarea>
                  } @else {
                    <input
                      [id]="'note-' + field"
                      [attr.data-testid]="'note-' + field"
                      [formControlName]="field"
                      [readOnly]="!editable()"
                      [attr.maxlength]="field === 'icd10_code' ? 10 : null"
                      [attr.aria-invalid]="!!errorOf(field)"
                      [attr.aria-describedby]="noteDescribedBy(field)"
                      [class]="inputClass"
                      (input)="onEdit()"
                      (focus)="rememberCursor(field)"
                      (blur)="touch(field)"
                    />
                  }
                </mc-form-field>
              }
            </div>
          </section>

          @if (current.status === 'finalized') {
            <section
              data-testid="amendments"
              aria-labelledby="amendments-heading"
              class="flex flex-col gap-3 rounded-panel border border-border bg-surface px-5 py-4"
            >
              <div class="flex flex-wrap items-center gap-3">
                <h2 id="amendments-heading" class="text-15 font-bold">
                  {{ text.amendments.heading }}
                </h2>
                @if (isAuthor() && !amendOpen()) {
                  <button
                    type="button"
                    data-testid="amend-open"
                    [class]="secondaryClass + ' ms-auto'"
                    (click)="openAmend()"
                  >
                    {{ text.amendments.open }}
                  </button>
                }
              </div>
              <ol class="flex flex-col gap-3">
                @for (amendment of current.amendments; track amendment.id) {
                  <li
                    data-testid="amendment"
                    class="flex flex-col gap-1 border-s-2 border-primary ps-3"
                  >
                    <p class="text-13 font-semibold text-text">{{ amendment.motive }}</p>
                    <p class="whitespace-pre-line text-sm text-text">{{ amendment.text }}</p>
                    <p class="text-12 text-text-muted">
                      {{ amendmentBy(amendment.author_name, amendment.created_at) }}
                    </p>
                  </li>
                } @empty {
                  <li class="text-13 text-text-muted" data-testid="amendments-empty">
                    {{ text.amendments.empty }}
                  </li>
                }
              </ol>
              @if (amendOpen()) {
                <div [formGroup]="amendForm" data-testid="amend-form" class="flex flex-col gap-3">
                  <mc-form-field
                    fieldId="amend-motive"
                    [label]="text.amendments.motive"
                    [error]="amendError('motive')"
                  >
                    <input
                      id="amend-motive"
                      formControlName="motive"
                      maxlength="300"
                      [class]="inputClass"
                      [attr.aria-invalid]="!!amendError('motive')"
                      [attr.aria-describedby]="
                        describe('amend-motive', false, amendError('motive'))
                      "
                      (input)="tick()"
                      (blur)="tick()"
                    />
                  </mc-form-field>
                  <mc-form-field
                    fieldId="amend-text"
                    [label]="text.amendments.text"
                    [error]="amendError('text')"
                  >
                    <textarea
                      id="amend-text"
                      rows="3"
                      formControlName="text"
                      class="block w-full resize-y rounded-control border border-border-strong bg-surface px-3 py-2 text-sm text-text aria-[invalid=true]:border-danger"
                      [attr.aria-invalid]="!!amendError('text')"
                      [attr.aria-describedby]="describe('amend-text', false, amendError('text'))"
                      (input)="tick()"
                      (blur)="tick()"
                    ></textarea>
                  </mc-form-field>
                  <div class="flex flex-wrap gap-2">
                    <button
                      type="button"
                      data-testid="amend-submit"
                      [class]="primaryClass"
                      [disabled]="amendPending()"
                      (click)="addAmendment()"
                    >
                      @if (amendPending()) {
                        <span [class]="spinnerClass" aria-hidden="true"></span
                        >{{ text.amendments.adding }}
                      } @else {
                        {{ text.amendments.add }}
                      }
                    </button>
                    <button
                      type="button"
                      [class]="secondaryClass"
                      [disabled]="amendPending()"
                      (click)="closeAmend()"
                    >
                      {{ text.amendments.cancel }}
                    </button>
                  </div>
                </div>
              }
            </section>
          }
        </form>

        <div class="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4">
          @if (editable()) {
            <mc-ai-summary-panel [consultationId]="current.id" />
          }
          <mc-ai-draft-panel
            [consultationId]="current.id"
            [notes]="aiNotes()"
            [editable]="editable()"
            (accepted)="acceptAi($event)"
          />
        </div>
      </div>

      <mc-consultation-documents [consultationId]="current.id" [isAuthor]="isAuthor()" />
    }

    <ng-template #vitalInput let-field="field" let-hidden="hidden">
      <input
        inputmode="decimal"
        autocomplete="off"
        [id]="'vital-' + field"
        [attr.data-testid]="'vital-' + field"
        [attr.data-abnormal]="isAbnormal(field) ? 'true' : null"
        [attr.aria-label]="hidden ? labelOf(field) : null"
        [attr.aria-invalid]="!!errorOf(field) || (hidden && !!bpError())"
        [attr.aria-describedby]="vitalDescribedBy(field, hidden)"
        [formControl]="control(field)"
        [readOnly]="!editable()"
        [class]="vitalClass(field)"
        (input)="onEdit()"
        (blur)="touch(field)"
      />
    </ng-template>

    <mc-stale-version-dialog
      [stale]="stale()"
      (reload)="reloadAfterStale()"
      (continueEditing)="stale.set(null)"
    />

    <mc-modal-dialog
      [open]="finalizeOpen()"
      [heading]="finalizeTexts().heading"
      dialogRole="alertdialog"
      [dismissible]="!finalizing()"
      (dismissed)="finalizeOpen.set(false)"
    >
      <p body data-testid="finalize-body">{{ finalizeBody() }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          cdkFocusInitial
          [class]="secondaryClass"
          [disabled]="finalizing()"
          (click)="finalizeOpen.set(false)"
        >
          {{ text.finalize.cancel }}
        </button>
        <button
          type="button"
          data-testid="finalize-confirm"
          [class]="primaryClass"
          [disabled]="finalizing()"
          (click)="finalize()"
        >
          @if (finalizing()) {
            <span [class]="spinnerClass" aria-hidden="true"></span>{{ finalizeTexts().pending }}
          } @else {
            {{ finalizeTexts().confirm }}
          }
        </button>
      </div>
    </mc-modal-dialog>

    <mc-modal-dialog
      [open]="leaveOpen()"
      [heading]="formText.leaveHeading"
      dialogRole="alertdialog"
      [dismissible]="true"
      (dismissed)="answerLeave(false)"
    >
      <p body data-testid="leave-body">{{ formText.leaveBody(leaveName()) }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          data-testid="leave-stay"
          cdkFocusInitial
          [class]="secondaryClass"
          (click)="answerLeave(false)"
        >
          {{ formText.stay }}
        </button>
        <button
          type="button"
          data-testid="leave-confirm"
          [class]="dangerClass"
          (click)="answerLeave(true)"
        >
          {{ formText.leave }}
        </button>
      </div>
    </mc-modal-dialog>
  `,
})
export class ConsultationWorkspacePage implements HasUnsavedChanges, OnDestroy {
  /** Route parameter `:id` (component input binding). */
  readonly id = input.required<string>();

  protected readonly text = text;
  protected readonly formText = fr.formView;
  protected readonly patientText = fr.pages.patients;
  protected readonly prescriptionText = fr.pages.prescriptions;
  protected readonly recordVitals = fr.pages.patients.record.vitals;
  protected readonly breadcrumbLabel = text.breadcrumb;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly roomUrl = WAITING_ROOM_URL;
  protected readonly steps = STEPS;
  protected readonly labels = VITAL_LABELS;
  protected readonly textLabels = TEXT_LABELS;
  protected readonly gridVitals = GRID_VITALS;
  protected readonly bpFields: readonly VitalField[] = ['systolic', 'diastolic'];
  protected readonly textFields = TEXT_FIELDS;
  protected readonly systolicAlert = SYSTOLIC_ALERT;
  protected readonly phone = formatPhone;
  protected readonly describe = describedBy;

  private readonly api = inject(Api);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly form = buildForm();
  readonly amendForm = new FormGroup({
    motive: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(300)],
    }),
    text: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  readonly consultation = signal<Consultation | null>(null);
  protected readonly patient = signal<Patient | null>(null);
  private readonly medical = signal<MedicalRecord | null>(null);
  protected readonly medicalError = signal(false);
  private readonly bloodPressure = signal<readonly BloodPressure[]>([]);
  protected readonly loading = signal(false);
  protected readonly loadError = signal(false);
  protected readonly showSkeleton = signal(false);
  readonly autosave = signal<Autosave<ConsultationDraftValue> | null>(null);
  /** Fields accepted from an AI draft (RG-19): saved as `ai_sections`, tagged on screen. */
  protected readonly aiSections = signal<readonly TextField[]>([]);
  /** T-51: dictated text goes to the last note field the doctor was in (Anamnèse at first). */
  protected readonly dictationField = signal<TextField>(DEFAULT_DICTATION_FIELD);
  private readonly cursorKnown = new Set<TextField>();
  protected readonly stale = signal<StaleVersion | null>(null);
  protected readonly finalizeOpen = signal(false);
  /** « Finaliser » or « Terminer et facturer » (EF-38): same checks, same dialog. */
  protected readonly finalizeMode = signal<'finalize' | 'invoice'>('finalize');
  protected readonly finalizeTexts = computed(() =>
    this.finalizeMode() === 'invoice' ? text.finishAndInvoice : text.finalize,
  );
  protected readonly finalizing = signal(false);
  protected readonly amendOpen = signal(false);
  protected readonly amendPending = signal(false);
  protected readonly prescribing = signal(false);
  protected readonly leaveOpen = signal(false);
  private leaveAnswer: ((leave: boolean) => void) | null = null;
  /** The record was locked or replaced meanwhile: no more saves until it is reloaded. */
  private readonly locked = signal(false);
  /** Bumped on every edit / blur / server error so the computed views re-read the form. */
  private readonly revision = signal(0);
  private version = 0;
  private loadToken = 0;

  /** Everything the screen needs is loaded (the error panel replaces it otherwise, §9.4). */
  protected readonly ready = computed(
    () => !!this.consultation() && !!this.patient() && !this.loading() && !this.loadError(),
  );
  protected readonly isAuthor = computed(
    () => this.consultation()?.doctor === this.auth.user()?.id,
  );
  /** The author's draft (§3.2): the only state in which the note is edited. */
  readonly editable = computed(
    () => this.consultation()?.status === 'draft' && this.isAuthor() && !this.locked(),
  );
  protected readonly canFinalize = computed(() => this.editable());
  private readonly value = computed(() => {
    this.revision();
    return this.form.getRawValue();
  });
  protected readonly unsaved = computed(() => {
    this.revision();
    return this.autosave()?.dirty() ?? false;
  });
  protected readonly abnormal = computed(() => new Set(abnormalVitals(this.value())));
  /** D-51: what « Générer le brouillon » sends, the sections as displayed. */
  protected readonly aiNotes = computed(() => notesFromForm(this.value()));
  protected readonly bmi = computed(() => {
    const value = this.value();
    return bmiPreview(value.weight, value.height);
  });
  protected readonly bpError = computed(() => {
    this.revision();
    const control = this.form.get('systolic');
    const touched = control?.touched || this.form.get('diastolic')?.touched;
    const error = this.form.errors?.['bp'] as string | undefined;
    return touched && error ? error : null;
  });
  protected readonly heading = computed(() => {
    const current = this.consultation();
    return current ? text.heading(formatDate(current.date)) : '';
  });
  protected readonly patientLabel = computed(() => {
    const person = this.patient();
    return person ? patientName(person) : '';
  });
  protected readonly leaveName = computed(() => this.heading());
  protected readonly avatar = computed(() => initials(this.patientLabel()));
  protected readonly identityLine = computed(() => {
    const person = this.patient();
    return person ? this.patientText.identityLine(sexLabel(person.sex), ageLabel(person.age)) : '';
  });
  protected readonly coverageChips = computed(() => {
    const person = this.patient();
    if (!person) return [];
    const chips = [{ label: coverageLabel(person.coverage_organism), warning: false }];
    if (person.is_ald) chips.push({ label: this.patientText.ald, warning: true });
    return chips;
  });
  protected readonly allergies = computed(() => {
    const medical = this.medical();
    return medical ? allergyChips(medical.allergies) : null;
  });
  private readonly earlier = computed(() => {
    const current = this.consultation();
    return current ? earlierReadings(this.bloodPressure(), current.date) : [];
  });
  protected readonly trendPoints = computed(() => {
    const current = this.consultation();
    return current ? systolicPoints(this.earlier(), current.date, this.value().systolic) : [];
  });
  protected readonly bpDisplay = computed(() => {
    const value = this.value();
    if (this.errorOf('systolic') || this.errorOf('diastolic')) return null;
    return value.systolic && value.diastolic ? `${value.systolic}/${value.diastolic}` : null;
  });
  protected readonly bpAbnormal = computed(
    () => this.abnormal().has('systolic') || this.abnormal().has('diastolic'),
  );
  /** Mockup: « Tension au-dessus de 140/90 mmHg · 132/84 il y a 6 mois ». */
  protected readonly alertLine = computed(() => {
    const lines: string[] = [];
    if (this.bpAbnormal()) {
      const previous = this.earlier().at(-1);
      lines.push(
        previous
          ? text.vitals.bpHighSince(
              `${previous.systolic}/${previous.diastolic}`,
              agoLabel(previous.date),
            )
          : text.vitals.bpHigh,
      );
    }
    if (this.abnormal().has('temperature')) lines.push(text.vitals.feverHigh);
    if (this.abnormal().has('spo2')) lines.push(text.vitals.spo2Low);
    return lines.length > 0 ? lines.join(' · ') : null;
  });
  protected readonly finalizedLine = computed(() => {
    const at = this.consultation()?.finalized_at;
    return at ? text.finalizedOn(formatDate(at), formatTime(at)) : '';
  });
  protected readonly finalizeBody = computed(() => {
    const current = this.consultation();
    return current ? this.finalizeTexts().body(this.patientLabel(), formatDate(current.date)) : '';
  });

  constructor() {
    effect((onCleanup) => {
      if (!this.loading()) {
        this.showSkeleton.set(false);
        return;
      }
      const timer = setTimeout(() => this.showSkeleton.set(true), SKELETON_DELAY_MS);
      onCleanup(() => clearTimeout(timer));
    });
    effect(() => {
      this.id();
      untracked(() => void this.load());
    });
  }

  ngOnDestroy(): void {
    this.autosave()?.stop();
  }

  // --- Load -------------------------------------------------------------------------------

  async load(): Promise<void> {
    const token = ++this.loadToken;
    const id = this.id();
    this.autosave()?.stop();
    this.loading.set(true);
    this.loadError.set(false);
    this.patient.set(null);
    try {
      const current = await this.api.invoke(consultationsRetrieve, { id }, silentErrors());
      if (token !== this.loadToken) return;
      this.show(current);
      void this.loadPatient(current.patient, token);
    } catch (error: unknown) {
      if (token !== this.loadToken) return;
      const apiError = asApiError(error);
      if (apiError.status === 404) {
        void this.router.navigateByUrl('/404', { skipLocationChange: true });
      } else if (apiError.status === 403) {
        void this.router.navigateByUrl('/403', { skipLocationChange: true });
      } else if (apiError.status !== 401) {
        this.loadError.set(true);
      }
    } finally {
      if (token === this.loadToken) this.loading.set(false);
    }
  }

  /** Puts a consultation on screen and restarts the autosave from it. */
  private show(current: Consultation): void {
    this.version = current.version ?? 0;
    this.locked.set(false);
    this.stale.set(null);
    this.consultation.set(current);
    const saved = draftValueOf(current);
    this.form.reset(formValueOf(current));
    this.aiSections.set(saved.ai_sections);
    const autosave = new Autosave<ConsultationDraftValue>(
      {
        current: () => ({ ...this.form.getRawValue(), ai_sections: this.aiSections() }),
        changes: (value, last) => this.draftPatch(value, last),
        send: (changes, keepalive) => this.sendDraft(changes, keepalive),
        onError: (error) => this.onSaveError(error),
      },
      saved,
    );
    this.autosave.set(autosave);
    if (this.editable()) autosave.start();
    this.bump();
  }

  private async loadPatient(patientId: string, token: number): Promise<void> {
    this.medicalError.set(false);
    const [person, medical, vitals] = await Promise.allSettled([
      this.api.invoke(patientsRetrieve, { id: patientId }, silentErrors()),
      this.api.invoke(patientsRecord, { patient_id: patientId }, silentErrors()),
      this.api.invoke(patientsVitals, { patient_id: patientId }, silentErrors()),
    ]);
    if (token !== this.loadToken) return;
    if (person.status === 'fulfilled') {
      this.patient.set(person.value);
    } else {
      this.loadError.set(true);
    }
    if (medical.status === 'fulfilled') {
      this.medical.set(medical.value);
    } else {
      this.medicalError.set(true);
    }
    this.bloodPressure.set(
      vitals.status === 'fulfilled' ? (vitals.value.blood_pressure ?? []) : [],
    );
  }

  // --- Edit / autosave (EF-35, EF-36) -----------------------------------------------------

  protected control(field: VitalField): FormControl<string> {
    return this.form.controls[field];
  }

  protected onEdit(): void {
    this.autosave()?.changed();
    this.bump();
  }

  protected touch(field: VitalField | TextField): void {
    this.form.controls[field].markAsTouched();
    this.bump();
  }

  protected tick(): void {
    this.bump();
  }

  private bump(): void {
    this.revision.update((value) => value + 1);
  }

  protected errorOf(field: VitalField | TextField): string | null {
    this.revision();
    return controlError(this.form.controls[field]);
  }

  protected isAbnormal(field: VitalField): boolean {
    return this.abnormal().has(field);
  }

  protected labelOf(field: VitalField): string {
    return VITAL_LABELS[field];
  }

  protected isLong(field: TextField): boolean {
    return LONG_TEXT.has(field);
  }

  protected vitalClass(field: VitalField): string {
    const highlight = this.isAbnormal(field)
      ? ' border-warning bg-warning-tint font-semibold text-warning'
      : '';
    return `${INPUT_CLASS} tabular-nums${highlight}`;
  }

  protected vitalDescribedBy(field: VitalField, pair: boolean): string | null {
    if (!pair) return describedBy(`vital-${field}`, this.isAbnormal(field), this.errorOf(field));
    const ids = [
      this.errorOf(field) ? `vital-${field}-error` : null,
      this.bpError() ? 'bp-error' : null,
      this.isAbnormal(field) ? 'vitals-alert' : null,
    ].filter(Boolean);
    return ids.length > 0 ? ids.join(' ') : null;
  }

  /** The changes to save: the valid form fields, plus the AI tags when they changed. */
  private draftPatch(
    value: ConsultationDraftValue,
    last: ConsultationDraftValue,
  ): Partial<ConsultationDraftValue> {
    const { ai_sections: tags, ...form } = value;
    const { ai_sections: savedTags, ...savedForm } = last;
    const changes: Partial<ConsultationDraftValue> = this.sendable(draftChanges(form, savedForm));
    return sameValue(tags, savedTags) ? changes : { ...changes, ai_sections: tags };
  }

  // --- AI draft (RG-19, D-51) -------------------------------------------------------------

  protected isAiTagged(field: TextField): boolean {
    return this.aiSections().includes(field);
  }

  protected noteDescribedBy(field: TextField): string | null {
    const ids = [
      describedBy(`note-${field}`, field === 'icd10_code', this.errorOf(field)),
      this.isAiTagged(field) ? `note-${field}-tag` : null,
    ].filter(Boolean);
    return ids.length > 0 ? ids.join(' ') : null;
  }

  /**
   * « Accepter » in the panel: the section's text replaces the field's, the field is tagged
   * (the tag stays if the doctor edits it afterwards, RG-19) and the autosave sends both.
   * Nothing else happens: the consultation stays a draft (IA-03).
   */
  protected acceptAi(accepted: AcceptedSection): void {
    if (!this.editable()) return;
    const control = this.form.controls[accepted.field];
    control.setValue(accepted.text);
    control.markAsDirty();
    control.markAsTouched();
    if (!this.aiSections().includes(accepted.field)) {
      this.aiSections.update((fields) => [...fields, accepted.field]);
    }
    this.onEdit();
  }

  protected rememberCursor(field: TextField): void {
    if (!isDictationField(field)) return;
    this.dictationField.set(field);
    this.cursorKnown.add(field);
  }

  /**
   * T-51 (IA-F2): the dictated text goes in at the cursor (or replaces the selection) of the
   * last note field used, at the end if the doctor never was in it. Like typing: the field is
   * saved by the autosave, never tagged as an AI draft, and the caret ends after the text.
   */
  protected insertDictation(spoken: string): void {
    if (!this.editable()) return;
    const field = this.dictationField();
    const control = this.form.controls[field];
    const element = this.host.nativeElement.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      `#note-${field}`,
    );
    const current = control.value ?? '';
    const known = this.cursorKnown.has(field) && element !== null;
    const start = known ? (element.selectionStart ?? current.length) : current.length;
    const end = known ? (element.selectionEnd ?? start) : current.length;
    const result = insertAt(current, start, end, spoken);
    control.setValue(result.value);
    control.markAsDirty();
    control.markAsTouched();
    this.onEdit();
    this.notifications.success(text.dictation.inserted(TEXT_LABELS[field]));
    afterNextRender(
      () => {
        const target = this.host.nativeElement.querySelector<
          HTMLInputElement | HTMLTextAreaElement
        >(`#note-${field}`);
        target?.focus();
        target?.setSelectionRange(result.caret, result.caret);
      },
      { injector: this.injector },
    );
  }

  /** Fields refused by the server stay out of the next saves until they are edited. */
  private sendable(changes: Partial<ConsultationFormValue>): Partial<ConsultationFormValue> {
    const result: Partial<ConsultationFormValue> = {};
    for (const [field, value] of Object.entries(changes) as [VitalField | TextField, string][]) {
      if (!this.form.controls[field].hasError(SERVER_ERROR_KEY)) result[field] = value;
    }
    return result;
  }

  private async sendDraft(
    changes: Partial<ConsultationDraftValue>,
    keepalive: boolean,
  ): Promise<void> {
    const id = this.id();
    const context = keepalive ? keepAlive(silentErrors()) : silentErrors();
    const updated = await this.api.invoke(
      consultationsPartialUpdate,
      { id, body: toPatch(changes, this.version) },
      context,
    );
    // RG-26: the next save is based on the version this one produced.
    this.version = updated.version ?? this.version;
    this.consultation.update((current) =>
      current
        ? { ...current, version: updated.version, bmi: updated.bmi, abnormal: updated.abnormal }
        : current,
    );
    this.bump();
  }

  private onSaveError(error: unknown): 'stop' | 'retry' {
    const apiError = asApiError(error);
    if (apiError.status === 409 && apiError.code === 'stale_version') {
      this.locked.set(true);
      this.stale.set(staleVersionOf(apiError));
      return 'stop';
    }
    if (apiError.status === 409 || apiError.status === 403) {
      // Finalized meanwhile (RG-16) or no longer the author's: shown read-only.
      this.locked.set(true);
      this.notifications.error(text.lockedReloaded);
      void this.load();
      return 'stop';
    }
    if (apiError.status === 400) {
      const unmatched = applyServerErrors(this.form, apiError);
      if (unmatched.length > 0) this.notifications.error(unmatched.join(' '));
      this.bump();
      this.focusFirstInvalid();
    }
    this.bump();
    return 'retry';
  }

  /** « Réessayer » of the indicator. */
  protected saveNow(): void {
    void this.autosave()?.flush();
  }

  protected reloadAfterStale(): void {
    this.stale.set(null);
    void this.load();
  }

  /** The page is hidden (tab switched, closed, app backgrounded): save now, keepalive. */
  protected onVisibilityChange(): void {
    if (document.visibilityState === 'hidden') this.saveOnHide();
  }

  protected saveOnHide(): void {
    if (this.editable() && this.autosave()?.hasUnsaved()) {
      void this.autosave()?.flush({ keepalive: true });
    }
  }

  /**
   * Reload / tab close: the valid changes leave at once in a keepalive request; the browser
   * asks for confirmation only when some input cannot be saved (invalid vital).
   */
  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    const autosave = this.autosave();
    if (!this.editable() || !autosave?.hasUnsaved() || this.auth.status() === 'anonymous') {
      return;
    }
    void autosave.flush({ keepalive: true });
    if (this.hasUnsendable()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  /** Changes that no save can carry (invalid values). */
  private hasUnsendable(): boolean {
    const autosave = this.autosave();
    if (!autosave) return false;
    const current = this.form.getRawValue();
    const changes = this.sendable(draftChanges(current, autosave.savedValue));
    return Object.keys(current).some(
      (field) =>
        current[field as keyof ConsultationFormValue] !==
          autosave.savedValue[field as keyof ConsultationFormValue] && !(field in changes),
    );
  }

  /** For `unsavedChangesGuard`: saves first, asks only when something is still unsaved. */
  async canLeave(): Promise<boolean> {
    const autosave = this.autosave();
    const amendDraft =
      this.amendOpen() && (this.amendForm.value.text || this.amendForm.value.motive);
    if (this.editable() && autosave?.hasUnsaved()) {
      await autosave.flush();
    }
    if (!(this.editable() && autosave?.hasUnsaved()) && !amendDraft) {
      return true;
    }
    this.leaveAnswer?.(false);
    this.leaveOpen.set(true);
    return new Promise<boolean>((resolve) => (this.leaveAnswer = resolve));
  }

  protected answerLeave(leave: boolean): void {
    this.leaveOpen.set(false);
    this.leaveAnswer?.(leave);
    this.leaveAnswer = null;
  }

  // --- Finalize (EF-37) -------------------------------------------------------------------

  protected askFinalize(mode: 'finalize' | 'invoice'): void {
    this.finalizeMode.set(mode);
    this.form.markAllAsTouched();
    this.bump();
    if (this.form.invalid) {
      this.notifications.error(text.finalize.invalid);
      this.focusFirstInvalid();
      return;
    }
    this.finalizeOpen.set(true);
  }

  protected async finalize(): Promise<void> {
    const autosave = this.autosave();
    if (this.finalizing() || !autosave) return;
    this.finalizing.set(true);
    try {
      if (!(await autosave.flush()) || autosave.hasUnsaved()) {
        this.finalizeOpen.set(false);
        if (!this.stale() && !this.locked()) this.notifications.error(text.finalize.unsaved);
        return;
      }
      if (this.finalizeMode() === 'invoice') {
        // EF-38: finalized and invoiced all or nothing; the draft invoice opens.
        const invoice = await this.api.invoke(
          consultationsFinalizeAndInvoice,
          { id: this.id(), body: { version: this.version } },
          silentErrors(),
        );
        autosave.stop();
        this.finalizeOpen.set(false);
        this.notifications.success(text.finishAndInvoice.done(this.patientLabel()));
        void this.router.navigateByUrl(`/apps/billing/${invoice.id}`);
        return;
      }
      const finalized = await this.api.invoke(
        consultationsFinalize,
        { id: this.id(), body: { version: this.version } },
        silentErrors(),
      );
      autosave.stop();
      this.version = finalized.version ?? this.version;
      this.consultation.set(finalized);
      this.form.reset(formValueOf(finalized));
      this.aiSections.set(aiSectionsOf(finalized));
      autosave.reset(draftValueOf(finalized));
      this.finalizeOpen.set(false);
      this.notifications.success(text.finalize.done(this.patientLabel()));
    } catch (error: unknown) {
      this.finalizeOpen.set(false);
      const apiError = asApiError(error);
      if (apiError.status === 409 && apiError.code === 'stale_version') {
        this.locked.set(true);
        autosave.stop();
        this.stale.set(staleVersionOf(apiError));
      } else if (apiError.status === 409) {
        this.notifications.error(text.lockedReloaded);
        void this.load();
      } else if (apiError.status !== 401) {
        this.notifications.error(apiError.message);
      }
    } finally {
      this.finalizing.set(false);
      this.bump();
    }
  }

  // --- Prescribe (EF-39) -----------------------------------------------------------------

  /**
   * « Prescrire » (mockup): the consultation's pending input is saved, then a new draft
   * prescription of this consultation is created and opened (nothing left behind if the
   * input cannot be saved).
   */
  protected async prescribe(): Promise<void> {
    if (this.prescribing()) return;
    this.prescribing.set(true);
    try {
      // The note is saved first: the guard would otherwise ask after the draft exists.
      const autosave = this.autosave();
      if (this.editable() && autosave?.hasUnsaved()) {
        await autosave.flush();
        if (autosave.hasUnsaved()) {
          if (!this.stale() && !this.locked()) {
            this.notifications.error(this.prescriptionText.section.prescribeUnsaved);
          }
          this.focusFirstInvalid();
          return;
        }
      }
      const created = await this.api.invoke(
        prescriptionsCreate,
        { body: { consultation: this.id() } },
        silentErrors(),
      );
      void this.router.navigateByUrl(prescriptionUrl(created.id));
    } catch (error: unknown) {
      const apiError = asApiError(error);
      if (apiError.status !== 401) {
        this.notifications.error(apiError.message || this.prescriptionText.section.prescribeError);
      }
    } finally {
      this.prescribing.set(false);
    }
  }

  // --- Amendments (RG-16) -----------------------------------------------------------------

  protected openAmend(): void {
    this.amendForm.reset();
    this.amendOpen.set(true);
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLElement>('#amend-motive')?.focus(),
      {
        injector: this.injector,
      },
    );
  }

  protected closeAmend(): void {
    this.amendOpen.set(false);
    this.amendForm.reset();
  }

  protected amendError(field: 'motive' | 'text'): string | null {
    this.revision();
    return controlError(this.amendForm.controls[field]);
  }

  protected amendmentBy(author: string, at: string): string {
    return text.amendments.by(author, formatDate(at), formatTime(at));
  }

  protected async addAmendment(): Promise<void> {
    if (this.amendPending()) return;
    this.amendForm.markAllAsTouched();
    this.bump();
    if (this.amendForm.invalid) {
      this.focusFirstInvalid();
      return;
    }
    this.amendPending.set(true);
    try {
      const amendment = await this.api.invoke(
        consultationsAmendmentsCreate,
        { id: this.id(), body: this.amendForm.getRawValue() },
        silentErrors(),
      );
      this.consultation.update((current) =>
        current ? { ...current, amendments: [...current.amendments, amendment] } : current,
      );
      this.closeAmend();
      this.notifications.success(text.amendments.added);
    } catch (error: unknown) {
      const apiError = asApiError(error);
      if (apiError.status === 400) {
        const unmatched = applyServerErrors(this.amendForm, apiError);
        if (unmatched.length > 0) this.notifications.error(unmatched.join(' '));
        this.focusFirstInvalid();
      } else if (apiError.status !== 401) {
        this.notifications.error(apiError.message);
      }
    } finally {
      this.amendPending.set(false);
      this.bump();
    }
  }

  private focusFirstInvalid(): void {
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      { injector: this.injector },
    );
  }
}
