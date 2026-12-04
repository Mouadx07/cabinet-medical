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
} from '@angular/core';
import { FormArray, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  LucideLock,
  LucidePlus,
  LucideRotateCw,
  LucideTrash2,
  LucideTriangleAlert,
} from '@lucide/angular';

import {
  Api,
  medicationsList,
  patientsRecord,
  patientsRetrieve,
  prescriptionTemplatesCreate,
  prescriptionTemplatesList,
  prescriptionsCancel,
  prescriptionsPartialUpdate,
  prescriptionsPdf,
  prescriptionsRenew,
  prescriptionsRetrieve,
  prescriptionsValidate,
} from '../../core/api';
import { AllergyAlert } from '../../core/api/models/allergy-alert';
import { Medication } from '../../core/api/models/medication';
import { MedicalRecord } from '../../core/api/models/medical-record';
import { Patient } from '../../core/api/models/patient';
import { Prescription } from '../../core/api/models/prescription';
import { PrescriptionLine } from '../../core/api/models/prescription-line';
import { PrescriptionTemplate } from '../../core/api/models/prescription-template';
import { AuthService } from '../../core/auth/auth.service';
import { ApiError, asApiError } from '../../core/http/api-error';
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
import { formatDate, formatPhone, formatTime } from '../../ui/format/format';
import {
  StaleVersion,
  StaleVersionDialog,
  staleVersionOf,
} from '../../ui/form-view/stale-version-dialog';
import { StatusStepper } from '../../ui/form-view/status-stepper';
import { HasUnsavedChanges } from '../../ui/form-view/unsaved-changes.guard';
import { Autocomplete, AutocompleteOption } from '../../ui/forms/autocomplete';
import { FormField, INPUT_CLASS, controlError, describedBy } from '../../ui/forms/form-field';
import { ListView } from '../../ui/list-view/list-view';
import { ListColumn, initials } from '../../ui/list-view/list-view.model';
import { PatientIdentityBar } from '../../ui/patient-identity-bar/patient-identity-bar';
import { SKELETON_DELAY_MS } from '../../ui/states/loading';
import { ageLabel, coverageLabel, patientName, sexLabel } from '../patients/patients.model';
import { allergyChips, saveBlob } from '../patients/record/patient-record.model';
import { PdfPreviewDialog, PdfRequest } from './pdf-preview-dialog';
import {
  EMPTY_LINE,
  LineForm,
  LineFormValue,
  MAX_LINES,
  PRESCRIPTION_STEPS,
  alertsByLine,
  alertsOf,
  consultationUrl,
  justificationError,
  lineForm,
  lineName,
  lineRequest,
  lineValueOf,
  matchedOnLabel,
  medicationOption,
  prescriptionLabel,
  prescriptionUrl,
  templateLineRequest,
} from './prescriptions.model';

const text = fr.pages.prescriptions;

type LineField = 'text' | 'dosage' | 'form' | 'posology' | 'duration' | 'quantity';
type AfterOverride = 'save' | 'validate';

/** Read-only lines of a validated or cancelled prescription (view kit list). */
const LINE_COLUMNS: readonly ListColumn<PrescriptionLine>[] = [
  { key: 'display_name', label: text.lines.medication },
  { key: 'form', label: text.lines.form, muted: true },
  { key: 'posology', label: text.lines.posology },
  {
    key: 'duration_days',
    label: text.lines.duration,
    value: (row) => (row.duration_days === null ? '' : text.lines.duration_days(row.duration_days)),
  },
  { key: 'quantity', label: text.lines.quantity, type: 'number' },
];

/**
 * Prescription form (M-07, T-39): the author edits the draft's lines (catalog suggestions or
 * free text, EF-39), applies or saves favorites, saves; an unjustified allergy match blocks
 * the save and the validation (EF-40, RG-18) until each line is removed or justified (≥ 10
 * characters, D-52). « Valider » numbers it and locks it (RG-17); then « Aperçu PDF »,
 * « Télécharger le PDF » (EF-41, audited EF-43), « Renouveler » (EF-44) and « Annuler »
 * (reason required, kept struck through). Any other doctor sees it read-only.
 */
@Component({
  selector: 'mc-prescription-form-page',
  imports: [
    Autocomplete,
    FormField,
    ListView,
    LucideLock,
    LucidePlus,
    LucideRotateCw,
    LucideTrash2,
    LucideTriangleAlert,
    ModalDialog,
    PatientIdentityBar,
    PdfPreviewDialog,
    ReactiveFormsModule,
    RouterLink,
    StaleVersionDialog,
    StatusStepper,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col gap-4 px-4 py-5 md:px-6' },
  template: `
    @if (loadError()) {
      <div
        role="alert"
        data-testid="prescription-error"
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
          <div data-testid="prescription-skeleton" class="flex flex-col gap-4">
            <span class="block h-20 animate-pulse rounded-panel bg-surface-muted"></span>
            <span class="block h-72 animate-pulse rounded-panel bg-surface-muted"></span>
          </div>
        }
      </div>
    }

    @if (ready() && prescription(); as current) {
      <nav
        [attr.aria-label]="text.breadcrumb"
        class="flex items-center gap-2 text-13 text-text-muted"
      >
        <a
          data-testid="back-to-consultation"
          [routerLink]="consultationLink()"
          class="hover:text-text hover:underline"
          >{{ text.backToConsultation }}</a
        >
        <span aria-hidden="true">›</span>
        <span class="font-semibold text-text" data-testid="prescription-title">{{ title() }}</span>
        @if (dirty()) {
          <span class="ms-auto text-12 font-medium text-warning" data-testid="dirty">{{
            formText.dirty
          }}</span>
        }
      </nav>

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
          @if (current.status !== 'cancelled') {
            <mc-status-stepper
              [label]="text.statusLabel"
              [steps]="steps"
              [value]="current.status"
            />
          }
          @if (editable()) {
            <button
              type="button"
              data-testid="save"
              [class]="secondaryClass"
              [disabled]="busy()"
              (click)="save()"
            >
              @if (saving()) {
                <span [class]="spinnerClass" aria-hidden="true"></span>{{ text.saving }}
              } @else {
                {{ text.save }}
              }
            </button>
            <button
              type="button"
              data-testid="validate"
              [class]="primaryClass"
              [disabled]="busy()"
              (click)="askValidate()"
            >
              {{ text.validate.action }}
            </button>
          }
          @if (current.status === 'validated') {
            <button
              type="button"
              data-testid="pdf-preview-open"
              [class]="secondaryClass"
              (click)="openPdf()"
            >
              {{ text.pdf.preview }}
            </button>
            <button
              type="button"
              data-testid="pdf-download-direct"
              [class]="secondaryClass"
              [disabled]="downloading()"
              (click)="downloadPdf()"
            >
              {{ text.pdf.download }}
            </button>
            @if (isAuthor()) {
              <button
                type="button"
                data-testid="renew"
                [class]="primaryClass"
                [disabled]="renewing()"
                (click)="renew()"
              >
                @if (renewing()) {
                  <span [class]="spinnerClass" aria-hidden="true"></span>{{ text.renew.pending }}
                } @else {
                  {{ text.renew.action }}
                }
              </button>
            }
          }
          @if (isAuthor() && current.status !== 'cancelled') {
            <button
              type="button"
              data-testid="cancel-open"
              [class]="secondaryClass"
              (click)="openCancel()"
            >
              {{ text.cancel.action }}
            </button>
          }
        </mc-patient-identity-bar>
      }

      @if (current.status === 'cancelled') {
        <p
          role="status"
          data-testid="cancelled-banner"
          class="rounded-control bg-surface-muted px-4 py-3 text-sm text-text"
        >
          <span class="font-semibold">{{ text.statuses.cancelled }}</span> ·
          {{ cancelledLine() }}
        </p>
      } @else if (current.status === 'validated') {
        <p
          role="status"
          data-testid="validated-banner"
          class="flex items-center gap-2 rounded-control bg-surface-muted px-4 py-3 text-sm text-text"
        >
          <svg lucideLock [size]="15" aria-hidden="true"></svg>{{ validatedLine() }}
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
      @if (current.renewed_from) {
        <p class="text-13 text-text-muted" data-testid="renewed-from">{{ text.renewedFrom }}</p>
      }

      <section
        aria-labelledby="lines-heading"
        data-testid="lines"
        class="flex flex-col gap-4 rounded-panel border border-border bg-surface px-5 py-4"
        [class.line-through]="current.status === 'cancelled'"
      >
        <div class="flex flex-wrap items-center gap-3">
          <h2 id="lines-heading" class="text-15 font-bold">{{ text.lines.heading }}</h2>
          @if (editable()) {
            <div class="ms-auto flex flex-wrap items-end gap-2" data-testid="favorites">
              <label for="favorite-select" class="sr-only">{{ text.favorites.applyLabel }}</label>
              <select
                id="favorite-select"
                data-testid="favorite-select"
                [class]="inputClass + ' w-56'"
                [formControl]="favorite"
                [attr.aria-describedby]="favoritesNote() ? 'favorites-note' : null"
              >
                <option value="">{{ text.favorites.choose }}</option>
                @for (template of templates(); track template.id) {
                  <option [value]="template.id">{{ template.name }}</option>
                }
              </select>
              <button
                type="button"
                data-testid="favorite-apply"
                [class]="secondaryClass"
                [disabled]="!favorite.value"
                (click)="applyFavorite()"
              >
                {{ text.favorites.applyAction }}
              </button>
              <button
                type="button"
                data-testid="favorite-save-open"
                [class]="secondaryClass"
                (click)="openFavorite()"
              >
                {{ text.favorites.save }}
              </button>
              @if (favoritesNote(); as note) {
                <p id="favorites-note" class="w-full text-end text-12 text-text-muted">
                  {{ note }}
                </p>
              }
            </div>
          }
        </div>

        @if (editable()) {
          <form
            novalidate
            data-testid="lines-form"
            class="flex flex-col gap-3"
            (submit)="$event.preventDefault()"
          >
            @for (line of lines.controls; track line; let index = $index) {
              <fieldset
                data-testid="line"
                class="grid gap-x-4 gap-y-3 rounded-card border px-4 py-3 md:grid-cols-6"
                [class]="alertsAt(index).length > 0 ? 'border-danger' : 'border-border'"
                [formGroup]="line"
              >
                <legend class="px-1 text-13 font-semibold text-text">
                  {{ text.lines.line(index + 1) }}
                </legend>
                <mc-form-field
                  class="md:col-span-3"
                  [fieldId]="fieldId(index, 'text')"
                  [label]="text.lines.medication"
                  [hint]="text.lines.medicationHint"
                  [error]="errorOf(index, 'text')"
                  [tag]="line.controls.medication.value ? text.lines.catalog : null"
                >
                  <mc-autocomplete
                    [inputId]="fieldId(index, 'text')"
                    [control]="line.controls.text"
                    [search]="searchMedications"
                    [listLabel]="text.lines.medicationList"
                    [noMatch]="text.lines.noMatch"
                    [maxLength]="200"
                    [invalid]="!!errorOf(index, 'text')"
                    [describedBy]="describe(index, 'text', true)"
                    (selected)="pickMedication(index, $event)"
                    (typed)="typeMedication(index)"
                  />
                </mc-form-field>
                @for (field of shortFields; track field) {
                  <mc-form-field
                    [fieldId]="fieldId(index, field)"
                    [label]="labels[field]"
                    [error]="errorOf(index, field)"
                  >
                    <input
                      type="text"
                      autocomplete="off"
                      [id]="fieldId(index, field)"
                      [attr.data-testid]="'line-' + field"
                      [attr.inputmode]="
                        field === 'duration' || field === 'quantity' ? 'numeric' : null
                      "
                      [attr.maxlength]="field === 'dosage' || field === 'form' ? 60 : 3"
                      [formControlName]="field"
                      [class]="inputClass"
                      [attr.aria-invalid]="!!errorOf(index, field)"
                      [attr.aria-describedby]="describe(index, field, false)"
                      (input)="edited()"
                      (blur)="touch(index, field)"
                    />
                  </mc-form-field>
                }
                <mc-form-field
                  class="md:col-span-5"
                  [fieldId]="fieldId(index, 'posology')"
                  [label]="text.lines.posology"
                  [error]="errorOf(index, 'posology')"
                >
                  <input
                    type="text"
                    autocomplete="off"
                    [id]="fieldId(index, 'posology')"
                    data-testid="line-posology"
                    maxlength="300"
                    formControlName="posology"
                    [attr.placeholder]="text.lines.posologyPlaceholder"
                    [class]="inputClass"
                    [attr.aria-invalid]="!!errorOf(index, 'posology')"
                    [attr.aria-describedby]="describe(index, 'posology', false)"
                    (input)="edited()"
                    (blur)="touch(index, 'posology')"
                  />
                </mc-form-field>
                <div class="flex items-end md:justify-end">
                  <button
                    type="button"
                    data-testid="line-remove"
                    [attr.aria-label]="text.lines.remove(index + 1)"
                    [class]="secondaryClass"
                    (click)="removeLine(index)"
                  >
                    <svg lucideTrash2 [size]="15" aria-hidden="true"></svg
                    >{{ text.lines.removeShort }}
                  </button>
                </div>
                @for (alert of alertsAt(index); track alert.allergy) {
                  <p
                    data-testid="line-alert"
                    class="flex items-center gap-2 rounded-control bg-danger-tint px-3 py-2 text-13 font-medium text-danger md:col-span-6"
                  >
                    <svg lucideTriangleAlert [size]="14" aria-hidden="true"></svg>
                    {{ alertLine(alert) }}
                    @if (line.controls.justification.value) {
                      <span class="font-normal text-text">
                        — {{ text.lines.justified(line.controls.justification.value) }}</span
                      >
                    }
                  </p>
                }
              </fieldset>
            } @empty {
              <div
                data-testid="lines-empty"
                class="rounded-card bg-surface-muted px-4 py-8 text-center"
              >
                <p class="text-14 font-semibold text-text">{{ text.lines.emptyTitle }}</p>
                <p class="mt-1 text-13 text-text-muted">{{ text.lines.emptyBody }}</p>
              </div>
            }
            <button
              type="button"
              data-testid="line-add"
              class="self-start"
              [class]="secondaryClass"
              [disabled]="lines.length >= maxLines"
              (click)="addLine()"
            >
              <svg lucidePlus [size]="15" aria-hidden="true"></svg>{{ text.lines.add }}
            </button>
            @if (lines.length >= maxLines) {
              <p class="text-12 text-text-muted">{{ text.lines.max(maxLines) }}</p>
            }
          </form>
        } @else {
          <mc-list-view
            data-testid="lines-list"
            [caption]="text.lines.caption"
            [columns]="lineColumns"
            [rows]="current.lines"
            [rowId]="lineId"
            [rowLabel]="lineLabel"
            [emptyTitle]="text.lines.emptyTitle"
          />
          @for (line of justifiedLines(); track line.id) {
            <p data-testid="line-justification" class="text-13 text-text-muted">
              {{ line.display_name }} — {{ text.lines.justified(line.override_justification) }}
            </p>
          }
        }
      </section>
    }

    <mc-modal-dialog
      [open]="allergyOpen()"
      [heading]="text.allergy.heading"
      dialogRole="alertdialog"
      [wide]="true"
      [dismissible]="!busy()"
      (dismissed)="closeAllergy()"
    >
      <p body>{{ text.allergy.body }}</p>
      <form
        novalidate
        data-testid="allergy-dialog"
        class="flex flex-col gap-4"
        (submit)="$event.preventDefault(); override()"
      >
        @for (item of allergyItems(); track item.index) {
          <div class="flex flex-col gap-2">
            @for (alert of item.alerts; track alert.allergy) {
              <p
                data-testid="allergy-item"
                class="flex items-start gap-2 text-sm font-medium text-danger"
              >
                <svg
                  lucideTriangleAlert
                  [size]="15"
                  aria-hidden="true"
                  class="mt-0.5 shrink-0"
                ></svg>
                {{ allergyLine(item.name, alert) }}
              </p>
            }
            <mc-form-field
              [fieldId]="'justification-' + item.index"
              [label]="text.allergy.justification(item.name)"
              [hint]="text.allergy.hint"
              [error]="justificationErrorAt(item.index)"
            >
              <textarea
                rows="2"
                maxlength="1000"
                data-testid="allergy-justification"
                [id]="'justification-' + item.index"
                [formControl]="item.control"
                [attr.aria-invalid]="!!justificationErrorAt(item.index)"
                [attr.aria-describedby]="justificationDescribedBy(item.index)"
                class="block w-full resize-y rounded-control border border-border-strong bg-surface px-3 py-2 text-sm text-text aria-[invalid=true]:border-danger"
                (input)="edited()"
                (blur)="item.control.markAsTouched(); edited()"
              ></textarea>
            </mc-form-field>
          </div>
        }
        <div class="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            cdkFocusInitial
            data-testid="allergy-back"
            [class]="secondaryClass"
            [disabled]="busy()"
            (click)="closeAllergy()"
          >
            {{ text.allergy.back }}
          </button>
          <button
            type="submit"
            data-testid="allergy-override"
            [class]="dangerClass"
            [disabled]="busy()"
          >
            @if (busy()) {
              <span [class]="spinnerClass" aria-hidden="true"></span>
            }
            {{
              afterOverride() === 'validate' ? text.allergy.overrideValidate : text.allergy.override
            }}
          </button>
        </div>
      </form>
    </mc-modal-dialog>

    <mc-modal-dialog
      [open]="validateOpen()"
      [heading]="text.validate.heading"
      dialogRole="alertdialog"
      [dismissible]="!busy()"
      (dismissed)="validateOpen.set(false)"
    >
      <p body data-testid="validate-body">{{ validateBody() }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          cdkFocusInitial
          [class]="secondaryClass"
          [disabled]="busy()"
          (click)="validateOpen.set(false)"
        >
          {{ text.validate.cancel }}
        </button>
        <button
          type="button"
          data-testid="validate-confirm"
          [class]="primaryClass"
          [disabled]="busy()"
          (click)="confirmValidate()"
        >
          @if (validating()) {
            <span [class]="spinnerClass" aria-hidden="true"></span>{{ text.validate.pending }}
          } @else {
            {{ text.validate.confirm }}
          }
        </button>
      </div>
    </mc-modal-dialog>

    <mc-modal-dialog
      [open]="cancelOpen()"
      [heading]="text.cancel.heading"
      dialogRole="alertdialog"
      [dismissible]="!cancelling()"
      (dismissed)="cancelOpen.set(false)"
    >
      <p body data-testid="cancel-body">{{ cancelBody() }}</p>
      <form
        novalidate
        class="flex flex-col gap-3"
        (submit)="$event.preventDefault(); confirmCancel()"
      >
        <mc-form-field fieldId="cancel-reason" [label]="text.cancel.reason" [error]="reasonError()">
          <input
            id="cancel-reason"
            type="text"
            autocomplete="off"
            maxlength="300"
            data-testid="cancel-reason"
            [formControl]="reason"
            [class]="inputClass"
            [attr.aria-invalid]="!!reasonError()"
            [attr.aria-describedby]="describedBy('cancel-reason', false, reasonError())"
            (input)="edited()"
            (blur)="reason.markAsTouched(); edited()"
          />
        </mc-form-field>
        <div class="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            [class]="secondaryClass"
            [disabled]="cancelling()"
            (click)="cancelOpen.set(false)"
          >
            {{ text.cancel.back }}
          </button>
          <button
            type="submit"
            data-testid="cancel-confirm"
            [class]="dangerClass"
            [disabled]="cancelling()"
          >
            @if (cancelling()) {
              <span [class]="spinnerClass" aria-hidden="true"></span>{{ text.cancel.pending }}
            } @else {
              {{ text.cancel.confirm }}
            }
          </button>
        </div>
      </form>
    </mc-modal-dialog>

    <mc-modal-dialog
      [open]="favoriteOpen()"
      [heading]="text.favorites.saveHeading"
      [dismissible]="!favoriteSaving()"
      (dismissed)="favoriteOpen.set(false)"
    >
      <p body>{{ text.favorites.saveBody }}</p>
      <form
        novalidate
        class="flex flex-col gap-3"
        (submit)="$event.preventDefault(); saveFavorite()"
      >
        <mc-form-field
          fieldId="favorite-name"
          [label]="text.favorites.name"
          [hint]="text.favorites.nameHint"
          [error]="favoriteNameError()"
        >
          <input
            id="favorite-name"
            type="text"
            autocomplete="off"
            maxlength="100"
            data-testid="favorite-name"
            [formControl]="favoriteName"
            [class]="inputClass"
            [attr.aria-invalid]="!!favoriteNameError()"
            [attr.aria-describedby]="describedBy('favorite-name', true, favoriteNameError())"
            (input)="edited()"
            (blur)="favoriteName.markAsTouched(); edited()"
          />
        </mc-form-field>
        <div class="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            [class]="secondaryClass"
            [disabled]="favoriteSaving()"
            (click)="favoriteOpen.set(false)"
          >
            {{ text.favorites.cancel }}
          </button>
          <button
            type="submit"
            data-testid="favorite-save"
            [class]="primaryClass"
            [disabled]="favoriteSaving()"
          >
            @if (favoriteSaving()) {
              <span [class]="spinnerClass" aria-hidden="true"></span>
            }
            {{ text.favorites.saveConfirm }}
          </button>
        </div>
      </form>
    </mc-modal-dialog>

    <mc-modal-dialog
      [open]="leaveOpen()"
      [heading]="formText.leaveHeading"
      dialogRole="alertdialog"
      [dismissible]="true"
      (dismissed)="answerLeave(false)"
    >
      <p body data-testid="leave-body">{{ formText.leaveBody(title()) }}</p>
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

    <mc-stale-version-dialog
      [stale]="stale()"
      (reload)="reloadAfterStale()"
      (continueEditing)="stale.set(null)"
    />
    <mc-pdf-preview-dialog [request]="pdf()" (closed)="pdf.set(null)" />
  `,
})
export class PrescriptionFormPage implements HasUnsavedChanges {
  /** Route parameter `:id` (component input binding). */
  readonly id = input.required<string>();

  protected readonly text = text;
  protected readonly formText = fr.formView;
  protected readonly patientText = fr.pages.patients;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly steps = PRESCRIPTION_STEPS;
  protected readonly maxLines = MAX_LINES;
  protected readonly lineColumns = LINE_COLUMNS;
  protected readonly phone = formatPhone;
  protected readonly describedBy = describedBy;
  protected readonly shortFields: readonly LineField[] = ['dosage', 'form', 'duration', 'quantity'];
  protected readonly labels: Readonly<Record<LineField, string>> = {
    text: text.lines.medication,
    dosage: text.lines.dosage,
    form: text.lines.form,
    posology: text.lines.posology,
    duration: text.lines.duration,
    quantity: text.lines.quantity,
  };
  protected readonly lineId = (line: PrescriptionLine): string => line.id;
  protected readonly lineLabel = (line: PrescriptionLine): string => line.display_name;

  private readonly api = inject(Api);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly lines = new FormArray<LineForm>([]);
  protected readonly favorite = new FormControl('', { nonNullable: true });
  protected readonly favoriteName = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(100)],
  });
  protected readonly reason = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(300)],
  });

  readonly prescription = signal<Prescription | null>(null);
  protected readonly patient = signal<Patient | null>(null);
  private readonly medical = signal<MedicalRecord | null>(null);
  protected readonly medicalError = signal(false);
  protected readonly loading = signal(false);
  protected readonly loadError = signal(false);
  protected readonly showSkeleton = signal(false);
  protected readonly saving = signal(false);
  protected readonly validating = signal(false);
  protected readonly renewing = signal(false);
  protected readonly cancelling = signal(false);
  protected readonly downloading = signal(false);
  protected readonly validateOpen = signal(false);
  protected readonly cancelOpen = signal(false);
  protected readonly favoriteOpen = signal(false);
  protected readonly favoriteSaving = signal(false);
  protected readonly templates = signal<readonly PrescriptionTemplate[]>([]);
  protected readonly favoritesNote = signal<string | null>(null);
  protected readonly stale = signal<StaleVersion | null>(null);
  protected readonly pdf = signal<PdfRequest | null>(null);
  protected readonly leaveOpen = signal(false);
  /** Lines of the current allergy alert (RG-18) and what to do once they are justified. */
  private readonly pendingAlerts = signal<readonly AllergyAlert[]>([]);
  protected readonly afterOverride = signal<AfterOverride>('save');
  private readonly justifications = new Map<number, FormControl<string>>();
  /** Alerts the server reported on the saved lines (shown on each line). */
  private readonly savedAlerts = signal<readonly AllergyAlert[]>([]);
  private readonly revision = signal(0);
  private savedValue = '[]';
  private version = 0;
  private loadToken = 0;
  private leaveAnswer: ((leave: boolean) => void) | null = null;

  protected readonly ready = computed(
    () => !!this.prescription() && !!this.patient() && !this.loading() && !this.loadError(),
  );
  protected readonly isAuthor = computed(
    () => this.prescription()?.doctor === this.auth.user()?.id,
  );
  /** The author's draft (§3.2, RG-17): the only state in which the lines are edited. */
  readonly editable = computed(() => this.prescription()?.status === 'draft' && this.isAuthor());
  protected readonly busy = computed(() => this.saving() || this.validating());
  protected readonly dirty = computed(() => {
    this.revision();
    return this.editable() && this.serialized() !== this.savedValue;
  });
  protected readonly title = computed(() => {
    const current = this.prescription();
    return current ? prescriptionLabel(current) : '';
  });
  protected readonly consultationLink = computed(() => {
    const current = this.prescription();
    return current ? consultationUrl(current.consultation) : '/apps/consultations';
  });
  protected readonly patientLabel = computed(() => {
    const person = this.patient();
    return person ? patientName(person) : '';
  });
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
  protected readonly validatedLine = computed(() => {
    const at = this.prescription()?.validated_at;
    return at ? text.validatedOn(formatDate(at), formatTime(at)) : '';
  });
  protected readonly cancelledLine = computed(() => {
    const current = this.prescription();
    return current
      ? text.cancelledBanner(formatDate(current.cancelled_at), current.cancel_reason)
      : '';
  });
  protected readonly justifiedLines = computed(
    () => this.prescription()?.lines.filter((line) => !!line.override_justification) ?? [],
  );
  protected readonly validateBody = computed(() => {
    this.revision();
    return text.validate.body(this.patientLabel(), this.lines.length);
  });
  protected readonly cancelBody = computed(() =>
    text.cancel.body(this.title(), this.patientLabel()),
  );
  protected readonly allergyOpen = computed(() => this.pendingAlerts().length > 0);
  protected readonly allergyItems = computed(() => {
    const byLine = alertsByLine(this.pendingAlerts());
    return [...byLine.entries()]
      .sort(([a], [b]) => a - b)
      .map(([index, alerts]) => ({
        index,
        alerts,
        name: lineName(this.lines.at(index)?.getRawValue() ?? EMPTY_LINE, index),
        control: this.justificationControl(index),
      }));
  });
  private readonly savedAlertsByLine = computed(() => alertsByLine(this.savedAlerts()));

  /** Catalog suggestions (EF-39): search accent-insensitive on the server. */
  protected readonly searchMedications = async (
    term: string,
  ): Promise<readonly AutocompleteOption<Medication>[]> => {
    const page = await this.api.invoke(medicationsList, { search: term }, silentErrors());
    return page.results.map(medicationOption);
  };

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

  // --- Load -------------------------------------------------------------------------------

  async load(): Promise<void> {
    const token = ++this.loadToken;
    this.loading.set(true);
    this.loadError.set(false);
    try {
      const current = await this.api.invoke(
        prescriptionsRetrieve,
        { id: this.id() },
        silentErrors(),
      );
      if (token !== this.loadToken) return;
      this.show(current);
      await this.loadPatient(current.patient, token);
      if (token === this.loadToken && this.editable()) void this.loadTemplates();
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

  private async loadPatient(patientId: string, token: number): Promise<void> {
    this.medicalError.set(false);
    const [person, medical] = await Promise.allSettled([
      this.api.invoke(patientsRetrieve, { id: patientId }, silentErrors()),
      this.api.invoke(patientsRecord, { patient_id: patientId }, silentErrors()),
    ]);
    if (token !== this.loadToken) return;
    if (person.status === 'fulfilled') this.patient.set(person.value);
    else this.loadError.set(true);
    if (medical.status === 'fulfilled') this.medical.set(medical.value);
    else this.medicalError.set(true);
  }

  private async loadTemplates(): Promise<void> {
    try {
      const page = await this.api.invoke(prescriptionTemplatesList, {}, silentErrors());
      this.templates.set(page.results.filter((template) => !template.is_archived));
      this.favoritesNote.set(page.results.length === 0 ? text.favorites.none : null);
    } catch {
      this.favoritesNote.set(text.favorites.loadError);
    }
  }

  /** Puts a prescription on screen: its lines become the editor's saved state. */
  private show(current: Prescription): void {
    this.version = current.version ?? 0;
    this.stale.set(null);
    this.prescription.set(current);
    this.savedAlerts.set(current.allergy_alerts);
    this.justifications.clear();
    this.lines.clear();
    for (const line of current.lines) this.lines.push(lineForm(lineValueOf(line)));
    this.savedValue = this.serialized();
    this.edited();
  }

  // --- Editor (EF-39) ---------------------------------------------------------------------

  private serialized(): string {
    return JSON.stringify(this.lines.getRawValue().map(lineRequest));
  }

  protected edited(): void {
    this.revision.update((value) => value + 1);
  }

  protected fieldId(index: number, field: LineField): string {
    return `line-${index}-${field}`;
  }

  protected errorOf(index: number, field: LineField): string | null {
    this.revision();
    return controlError(this.lines.at(index)?.controls[field] ?? null);
  }

  protected describe(index: number, field: LineField, hint: boolean): string | null {
    const id = this.fieldId(index, field);
    const ids = [
      describedBy(id, hint, this.errorOf(index, field)),
      field === 'text' && this.lines.at(index)?.controls.medication.value ? `${id}-tag` : null,
    ].filter(Boolean);
    return ids.length > 0 ? ids.join(' ') : null;
  }

  protected touch(index: number, field: LineField): void {
    this.lines.at(index)?.controls[field].markAsTouched();
    this.edited();
  }

  protected addLine(): void {
    if (this.lines.length >= MAX_LINES) return;
    this.lines.push(lineForm());
    this.edited();
    const index = this.lines.length - 1;
    this.focus(`#${this.fieldId(index, 'text')}`);
  }

  protected removeLine(index: number): void {
    this.lines.removeAt(index);
    // Indices of the saved alerts no longer match the lines: they come back on the next save.
    this.savedAlerts.set([]);
    this.edited();
    this.focus(
      this.lines.length > 0
        ? `#${this.fieldId(Math.min(index, this.lines.length - 1), 'text')}`
        : '[data-testid="line-add"]',
    );
  }

  /** A catalog entry chosen: its dosage and form fill the line (still editable). */
  protected pickMedication(index: number, medication: Medication): void {
    const line = this.lines.at(index);
    if (!line) return;
    line.patchValue({
      medication: medication.id,
      dosage: medication.strength,
      form: medication.form,
    });
    line.controls.text.markAsTouched();
    this.drugChanged(index);
  }

  /** The text was typed by hand: it is a free label until a suggestion is chosen again. */
  protected typeMedication(index: number): void {
    this.lines.at(index)?.controls.medication.setValue(null);
    this.drugChanged(index);
  }

  /**
   * Another medication on the line: its allergy justification was written for the previous
   * one, so it is dropped (RG-18, D-52) and the next save checks the new one from scratch.
   */
  private drugChanged(index: number): void {
    this.lines.at(index)?.controls.justification.setValue('');
    this.savedAlerts.update((alerts) => alerts.filter((alert) => alert.line !== index));
    this.edited();
  }

  protected alertsAt(index: number): readonly AllergyAlert[] {
    return this.savedAlertsByLine().get(index) ?? [];
  }

  protected alertLine(alert: AllergyAlert): string {
    return text.lines.alert(alert.substance, matchedOnLabel(alert));
  }

  // --- Save (EF-39, EF-40, RG-26) ---------------------------------------------------------

  /** « Enregistrer le brouillon ». Resolves to true when the server has the lines. */
  async save(after: AfterOverride = 'save'): Promise<boolean> {
    if (!this.editable() || this.busy()) return false;
    this.lines.markAllAsTouched();
    this.edited();
    if (this.lines.invalid) {
      this.notifications.error(text.invalid);
      this.focusFirstInvalid();
      return false;
    }
    this.saving.set(true);
    try {
      const updated = await this.api.invoke(
        prescriptionsPartialUpdate,
        {
          id: this.id(),
          body: { version: this.version, lines: this.lines.getRawValue().map(lineRequest) },
        },
        silentErrors(),
      );
      this.pendingAlerts.set([]);
      this.show(updated);
      if (after === 'save') this.notifications.success(text.saved);
      return true;
    } catch (error: unknown) {
      this.onWriteError(asApiError(error), after);
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  private onWriteError(apiError: ApiError, after: AfterOverride): void {
    if (apiError.status === 409 && apiError.code === 'allergy_alert') {
      this.openAllergy(alertsOf(apiError.extra), after);
    } else if (apiError.status === 409 && apiError.code === 'stale_version') {
      this.stale.set(staleVersionOf(apiError));
    } else if (apiError.status === 409 || apiError.status === 403) {
      this.notifications.error(text.lockedReloaded);
      void this.load();
    } else if (apiError.status === 400) {
      this.applyLineErrors(apiError);
    } else if (apiError.status !== 401) {
      this.notifications.error(apiError.message);
    }
  }

  /** Server field errors `lines.<i>.<field>` onto the editor; the rest as a toast. */
  private applyLineErrors(apiError: ApiError): void {
    const unmatched: string[] = [];
    const map: Record<string, LineField> = {
      label: 'text',
      medication: 'text',
      dosage: 'dosage',
      form: 'form',
      posology: 'posology',
      duration_days: 'duration',
      quantity: 'quantity',
    };
    for (const [path, messages] of Object.entries(apiError.fields)) {
      const match = /^lines\.(\d+)\.(\w+)$/.exec(path);
      const field = match ? map[match[2]] : undefined;
      const control = match && field ? this.lines.at(Number(match[1]))?.controls[field] : undefined;
      if (control) {
        control.setErrors({ server: messages.join(' ') });
        control.markAsTouched();
      } else {
        unmatched.push(...messages);
      }
    }
    this.notifications.error(unmatched.length > 0 ? unmatched.join(' ') : text.invalid);
    this.edited();
    this.focusFirstInvalid();
  }

  protected reloadAfterStale(): void {
    this.stale.set(null);
    void this.load();
  }

  // --- Allergy alert (EF-40, RG-18, D-52) -------------------------------------------------

  private justificationControl(index: number): FormControl<string> {
    let control = this.justifications.get(index);
    if (!control) {
      control = new FormControl(this.lines.at(index)?.controls.justification.value ?? '', {
        nonNullable: true,
      });
      this.justifications.set(index, control);
    }
    return control;
  }

  private openAllergy(alerts: readonly AllergyAlert[], after: AfterOverride): void {
    this.validateOpen.set(false);
    this.justifications.clear();
    this.afterOverride.set(after);
    this.savedAlerts.set(alerts);
    this.pendingAlerts.set(alerts);
  }

  protected closeAllergy(): void {
    this.pendingAlerts.set([]);
    this.justifications.clear();
  }

  protected justificationErrorAt(index: number): string | null {
    this.revision();
    const control = this.justifications.get(index);
    return control && control.touched ? justificationError(control.value) : null;
  }

  protected justificationDescribedBy(index: number): string | null {
    return describedBy(`justification-${index}`, true, this.justificationErrorAt(index));
  }

  protected allergyLine(name: string, alert: AllergyAlert): string {
    return text.allergy.item(name, alert.substance, matchedOnLabel(alert));
  }

  /** « Passer outre » : every alerted line needs its justification, then the save resumes. */
  protected async override(): Promise<void> {
    if (this.busy()) return;
    const items = this.allergyItems();
    for (const item of items) item.control.markAsTouched();
    this.edited();
    if (items.some((item) => justificationError(item.control.value) !== null)) {
      this.focusFirstInvalid('[data-testid="allergy-dialog"]');
      return;
    }
    for (const item of items) {
      this.lines.at(item.index)?.controls.justification.setValue(item.control.value.trim());
    }
    const after = this.afterOverride();
    if ((await this.save(after)) && after === 'validate') await this.validate();
  }

  // --- Validate (RG-17) -------------------------------------------------------------------

  protected askValidate(): void {
    if (this.lines.length === 0) {
      this.notifications.error(text.validate.empty);
      this.focus('[data-testid="line-add"]');
      return;
    }
    this.lines.markAllAsTouched();
    this.edited();
    if (this.lines.invalid) {
      this.notifications.error(text.invalid);
      this.focusFirstInvalid();
      return;
    }
    this.validateOpen.set(true);
  }

  /** Saves pending edits first (the allergy check may stop it), then validates. */
  protected async confirmValidate(): Promise<void> {
    if (this.busy()) return;
    if (this.dirty() && !(await this.save('validate'))) {
      this.validateOpen.set(false);
      return;
    }
    await this.validate();
  }

  private async validate(): Promise<void> {
    this.validating.set(true);
    try {
      const validated = await this.api.invoke(
        prescriptionsValidate,
        { id: this.id(), body: { version: this.version } },
        silentErrors(),
      );
      this.validateOpen.set(false);
      this.pendingAlerts.set([]);
      this.show(validated);
      this.notifications.success(text.validate.done(validated.number ?? ''));
    } catch (error: unknown) {
      this.validateOpen.set(false);
      this.onWriteError(asApiError(error), 'validate');
    } finally {
      this.validating.set(false);
    }
  }

  // --- Cancel (RG-17) ---------------------------------------------------------------------

  protected openCancel(): void {
    this.reason.reset('');
    this.cancelOpen.set(true);
    this.focus('#cancel-reason');
  }

  protected reasonError(): string | null {
    this.revision();
    return controlError(this.reason);
  }

  protected async confirmCancel(): Promise<void> {
    if (this.cancelling()) return;
    this.reason.markAsTouched();
    this.edited();
    if (!this.reason.value.trim()) {
      this.reason.setValue('');
      this.reason.markAsTouched();
      this.edited();
      this.focus('#cancel-reason');
      return;
    }
    this.cancelling.set(true);
    const label = this.title();
    try {
      const cancelled = await this.api.invoke(
        prescriptionsCancel,
        { id: this.id(), body: { version: this.version, reason: this.reason.value.trim() } },
        silentErrors(),
      );
      this.cancelOpen.set(false);
      this.show(cancelled);
      this.notifications.success(text.cancel.done(label));
    } catch (error: unknown) {
      this.cancelOpen.set(false);
      this.onWriteError(asApiError(error), 'save');
    } finally {
      this.cancelling.set(false);
    }
  }

  // --- Renew (EF-44) and PDF (EF-41, EF-43) -------------------------------------------------

  protected async renew(): Promise<void> {
    if (this.renewing()) return;
    this.renewing.set(true);
    try {
      const renewed = await this.api.invoke(
        prescriptionsRenew,
        { id: this.id(), body: {} },
        silentErrors(),
      );
      this.notifications.success(text.renew.done);
      void this.router.navigateByUrl(prescriptionUrl(renewed.id));
    } catch (error: unknown) {
      const apiError = asApiError(error);
      if (apiError.status !== 401) this.notifications.error(apiError.message);
    } finally {
      this.renewing.set(false);
    }
  }

  private pdfRequest(): PdfRequest | null {
    const current = this.prescription();
    if (!current?.number) return null;
    const id = current.id;
    return {
      name: this.title(),
      fileName: `${current.number}.pdf`,
      load: () => this.api.invoke(prescriptionsPdf, { id }, silentErrors()),
    };
  }

  protected openPdf(): void {
    this.pdf.set(this.pdfRequest());
  }

  protected async downloadPdf(): Promise<void> {
    const request = this.pdfRequest();
    if (!request || this.downloading()) return;
    this.downloading.set(true);
    try {
      saveBlob(await request.load(), request.fileName);
      this.notifications.success(text.pdf.downloaded(request.fileName));
    } catch (error: unknown) {
      if (asApiError(error).status !== 401) this.notifications.error(text.pdf.downloadError);
    } finally {
      this.downloading.set(false);
    }
  }

  // --- Favorites (EF-39) ------------------------------------------------------------------

  /** Appends the favorite's lines (the draft's own lines stay). */
  protected applyFavorite(): void {
    const template = this.templates().find((item) => item.id === this.favorite.value);
    if (!template) return;
    if (this.lines.length + template.lines.length > MAX_LINES) {
      this.notifications.error(text.favorites.tooMany);
      return;
    }
    for (const line of template.lines) this.lines.push(lineForm(lineValueOf(line)));
    this.favorite.setValue('');
    this.edited();
    this.notifications.success(text.favorites.applied(template.name));
  }

  protected openFavorite(): void {
    const valid = this.lines.controls.filter((line) => line.valid);
    if (valid.length === 0) {
      this.notifications.error(text.favorites.needLines);
      return;
    }
    this.favoriteName.reset('');
    this.favoriteOpen.set(true);
    this.focus('#favorite-name');
  }

  protected favoriteNameError(): string | null {
    this.revision();
    return controlError(this.favoriteName);
  }

  protected async saveFavorite(): Promise<void> {
    if (this.favoriteSaving()) return;
    this.favoriteName.markAsTouched();
    this.edited();
    const name = this.favoriteName.value.trim();
    if (!name) {
      this.favoriteName.setValue('');
      this.favoriteName.markAsTouched();
      this.focus('#favorite-name');
      return;
    }
    const lines = this.lines.controls
      .filter((line) => line.valid)
      .map((line) => templateLineRequest(line.getRawValue() as LineFormValue));
    this.favoriteSaving.set(true);
    try {
      const created = await this.api.invoke(
        prescriptionTemplatesCreate,
        { body: { name, lines } },
        silentErrors(),
      );
      this.templates.update((list) => [...list, created]);
      this.favoritesNote.set(null);
      this.favoriteOpen.set(false);
      this.notifications.success(text.favorites.savedToast(created.name));
    } catch (error: unknown) {
      const apiError = asApiError(error);
      const nameErrors = apiError.fields['name'];
      if (apiError.status === 400 && nameErrors?.length) {
        this.favoriteName.setErrors({ server: nameErrors.join(' ') });
        this.edited();
        this.focus('#favorite-name');
      } else if (apiError.status !== 401) {
        this.notifications.error(apiError.message);
      }
    } finally {
      this.favoriteSaving.set(false);
    }
  }

  // --- Leave (cahier §9.4) ----------------------------------------------------------------

  /** For `unsavedChangesGuard`: asks before dropping unsaved lines. */
  canLeave(): boolean | Promise<boolean> {
    if (!this.dirty()) return true;
    this.leaveAnswer?.(false);
    this.leaveOpen.set(true);
    return new Promise<boolean>((resolve) => (this.leaveAnswer = resolve));
  }

  protected answerLeave(leave: boolean): void {
    this.leaveOpen.set(false);
    this.leaveAnswer?.(leave);
    this.leaveAnswer = null;
  }

  private focus(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }

  private focusFirstInvalid(scope = ''): void {
    this.focus(`${scope} [aria-invalid="true"]`.trim());
  }
}
