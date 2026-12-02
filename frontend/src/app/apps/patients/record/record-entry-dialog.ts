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
import {
  AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';

import {
  Api,
  allergiesCreate,
  allergiesPartialUpdate,
  antecedentsCreate,
  antecedentsPartialUpdate,
  treatmentsCreate,
  treatmentsPartialUpdate,
} from '../../../core/api';
import { Allergy } from '../../../core/api/models/allergy';
import { AllergySeverityEnum } from '../../../core/api/models/allergy-severity-enum';
import { AllergyTypeEnum } from '../../../core/api/models/allergy-type-enum';
import { Antecedent } from '../../../core/api/models/antecedent';
import { AntecedentTypeEnum } from '../../../core/api/models/antecedent-type-enum';
import { CurrentTreatment } from '../../../core/api/models/current-treatment';
import { applyServerErrors } from '../../../core/forms/apply-server-errors';
import { asApiError } from '../../../core/http/api-error';
import { silentErrors } from '../../../core/http/http-context';
import { NotificationService } from '../../../core/notifications/notification.service';
import { fr } from '../../../i18n/fr';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../../ui/buttons/button-classes';
import { ModalDialog } from '../../../ui/dialog/modal-dialog';
import {
  FormField,
  INPUT_CLASS,
  controlError,
  describedBy,
  focusFirstInvalid,
} from '../../../ui/forms/form-field';

export type EntryKind = 'antecedent' | 'allergy' | 'treatment';
export type RecordEntry = Antecedent | Allergy | CurrentTreatment;

/** What the dialog edits: a new line of `kind`, or an existing one. */
export interface EntryEdit {
  readonly kind: EntryKind;
  readonly entry: RecordEntry | null;
}

const TEXTAREA_CLASS = INPUT_CLASS.replace('h-10', 'h-20 py-2');
const ANTECEDENT_TYPES: readonly AntecedentTypeEnum[] = ['medical', 'surgical', 'family', 'habit'];
const ALLERGY_TYPES: readonly AllergyTypeEnum[] = ['drug', 'food', 'environment', 'other'];
const SEVERITIES: readonly AllergySeverityEnum[] = ['mild', 'moderate', 'severe'];

type FieldName =
  | 'type'
  | 'label'
  | 'date'
  | 'remark'
  | 'substance'
  | 'dci_or_class'
  | 'reaction'
  | 'severity'
  | 'medication'
  | 'dosage'
  | 'start_date'
  | 'end_date';

/** Fields of each kind, in display order (cahier §11 Antécédent, Allergie, Traitement). */
const FIELDS: Readonly<Record<EntryKind, readonly FieldName[]>> = {
  antecedent: ['type', 'label', 'date', 'remark'],
  allergy: ['substance', 'dci_or_class', 'type', 'severity', 'reaction'],
  treatment: ['medication', 'dosage', 'start_date', 'end_date'],
};
const REQUIRED: ReadonlySet<string> = new Set([
  'antecedent.type',
  'antecedent.label',
  'allergy.substance',
  'allergy.type',
  'allergy.severity',
  'treatment.medication',
  'treatment.start_date',
]);
const MAX_LENGTH: Readonly<Partial<Record<FieldName, number>>> = {
  label: 200,
  remark: 1000,
  substance: 120,
  dci_or_class: 120,
  reaction: 200,
  medication: 200,
  dosage: 200,
};
const INPUT_TYPE: Readonly<Partial<Record<FieldName, string>>> = {
  date: 'date',
  start_date: 'date',
  end_date: 'date',
};

function endAfterStart(group: AbstractControl): ValidationErrors | null {
  const start = group.get('start_date')?.value as string | undefined;
  const end = group.get('end_date')?.value as string | undefined;
  return start && end && end < start ? { endBeforeStart: true } : null;
}

/** Short name of a line, for headings, toasts and confirmations. */
export function entryLabel(kind: EntryKind, entry: RecordEntry): string {
  if (kind === 'antecedent') return (entry as Antecedent).label;
  if (kind === 'allergy') return (entry as Allergy).substance;
  return (entry as CurrentTreatment).medication;
}

/**
 * Add / edit dialog of a record line (EF-19 antecedents, EF-20 allergies, EF-21 current
 * treatments): inline validation with focus on the first error, server field errors under
 * the fields, disabled submit while pending, version-checked edit (RG-26: a 409 closes the
 * dialog, says who changed the line and reloads it).
 */
@Component({
  selector: 'mc-record-entry-dialog',
  imports: [FormField, ModalDialog, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-modal-dialog
      [open]="edit() !== null"
      [heading]="heading()"
      [dismissible]="!pending()"
      (dismissed)="close()"
    >
      <form
        class="flex flex-col gap-4"
        novalidate
        data-testid="entry-form"
        [formGroup]="form()"
        (ngSubmit)="submit()"
      >
        @for (field of fields(); track field) {
          <mc-form-field
            [fieldId]="'entry-' + field"
            [label]="labels[field]"
            [hint]="hint(field)"
            [error]="error(field)"
          >
            @if (field === 'type' || field === 'severity') {
              <select
                [id]="'entry-' + field"
                [class]="inputClass"
                [formControlName]="field"
                [attr.aria-invalid]="!!error(field)"
                [attr.aria-describedby]="describedBy('entry-' + field, !!hint(field), error(field))"
              >
                <option value="" disabled>
                  {{ field === 'type' ? dialog.chooseType : dialog.chooseSeverity }}
                </option>
                @for (option of options(field); track option.value) {
                  <option [value]="option.value">{{ option.label }}</option>
                }
              </select>
            } @else if (field === 'remark') {
              <textarea
                [id]="'entry-' + field"
                [class]="textareaClass"
                [formControlName]="field"
                [attr.maxlength]="maxLength(field)"
                [attr.aria-invalid]="!!error(field)"
                [attr.aria-describedby]="describedBy('entry-' + field, false, error(field))"
              ></textarea>
            } @else {
              <input
                [id]="'entry-' + field"
                [type]="inputType(field)"
                autocomplete="off"
                [class]="inputClass"
                [formControlName]="field"
                [attr.maxlength]="maxLength(field)"
                [attr.aria-invalid]="!!error(field)"
                [attr.aria-describedby]="describedBy('entry-' + field, !!hint(field), error(field))"
              />
            }
          </mc-form-field>
        }
        @if (formError()) {
          <p role="alert" class="text-sm font-medium text-danger" data-testid="entry-error">
            {{ formError() }}
          </p>
        }
        <div class="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            [class]="secondaryClass"
            [disabled]="pending()"
            data-testid="entry-cancel"
            (click)="close()"
          >
            {{ text.cancel }}
          </button>
          <button
            type="submit"
            [class]="primaryClass"
            [disabled]="pending()"
            data-testid="entry-save"
          >
            @if (pending()) {
              <span [class]="spinnerClass" aria-hidden="true"></span>{{ text.pending }}
            } @else {
              {{ saveLabel() }}
            }
          </button>
        </div>
      </form>
    </mc-modal-dialog>
  `,
})
export class RecordEntryDialog {
  readonly patientId = input.required<string>();
  /** Line to add or edit; null = closed. */
  readonly edit = input<EntryEdit | null>(null);
  /** Saved line (the parent reloads), or null when closed without saving. */
  readonly closed = output<RecordEntry | null>();
  /** 409 stale version: the parent reloads the lists. */
  readonly stale = output();

  protected readonly text = fr.pages.patients.record;
  protected readonly dialog = this.text.dialog;
  protected readonly labels = this.dialog.fields;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly textareaClass = TEXTAREA_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly describedBy = describedBy;

  private readonly api = inject(Api);
  private readonly notifications = inject(NotificationService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly pending = signal(false);
  protected readonly formError = signal<string | null>(null);
  protected readonly form = signal(new FormGroup<Record<string, FormControl<string>>>({}));

  protected readonly fields = computed(() => {
    const edit = this.edit();
    return edit ? FIELDS[edit.kind] : [];
  });
  protected readonly heading = computed(() => {
    const edit = this.edit();
    if (!edit) return '';
    return edit.entry ? this.dialog.editHeading[edit.kind] : this.dialog.addHeading[edit.kind];
  });
  protected readonly saveLabel = computed(() => {
    const edit = this.edit();
    return edit ? this.dialog.save[edit.kind] : '';
  });

  constructor() {
    effect(() => {
      const edit = this.edit();
      if (edit) untracked(() => this.buildForm(edit));
    });
  }

  private buildForm(edit: EntryEdit): void {
    const entry = (edit.entry ?? {}) as Record<string, unknown>;
    const controls: Record<string, FormControl<string>> = {};
    for (const field of FIELDS[edit.kind]) {
      const validators = [];
      if (REQUIRED.has(`${edit.kind}.${field}`)) validators.push(Validators.required);
      const max = MAX_LENGTH[field];
      if (max) validators.push(Validators.maxLength(max));
      const value = entry[field];
      controls[field] = new FormControl(typeof value === 'string' ? value : '', {
        nonNullable: true,
        validators,
      });
    }
    this.form.set(
      new FormGroup(controls, { validators: edit.kind === 'treatment' ? endAfterStart : null }),
    );
    this.formError.set(null);
    this.pending.set(false);
  }

  protected hint(field: FieldName): string | null {
    return (this.dialog.hints as Partial<Record<FieldName, string>>)[field] ?? null;
  }

  protected inputType(field: FieldName): string {
    return INPUT_TYPE[field] ?? 'text';
  }

  protected maxLength(field: FieldName): number | null {
    return MAX_LENGTH[field] ?? null;
  }

  protected options(field: FieldName): { value: string; label: string }[] {
    const kind = this.edit()?.kind;
    if (field === 'severity') {
      return SEVERITIES.map((value) => ({ value, label: this.text.severities[value] }));
    }
    if (kind === 'antecedent') {
      return ANTECEDENT_TYPES.map((value) => ({ value, label: this.text.antecedentTypes[value] }));
    }
    return ALLERGY_TYPES.map((value) => ({ value, label: this.text.allergyTypes[value] }));
  }

  protected error(field: FieldName): string | null {
    const control = this.form().get(field);
    if (
      field === 'end_date' &&
      control?.touched &&
      this.form().hasError('endBeforeStart') &&
      !control.errors
    ) {
      return this.dialog.endBeforeStart;
    }
    return controlError(control);
  }

  protected close(): void {
    if (!this.pending()) this.closed.emit(null);
  }

  protected async submit(): Promise<void> {
    const edit = this.edit();
    if (!edit || this.pending()) return;
    const form = this.form();
    form.markAllAsTouched();
    if (form.invalid) {
      focusFirstInvalid(this.host.nativeElement, this.injector);
      return;
    }
    this.pending.set(true);
    this.formError.set(null);
    try {
      const saved = await this.send(edit);
      this.notifications.success(this.text.saved[edit.kind](entryLabel(edit.kind, saved)));
      this.pending.set(false);
      this.closed.emit(saved);
    } catch (error: unknown) {
      this.pending.set(false);
      const apiError = asApiError(error);
      if (apiError.status === 401) return;
      if (apiError.status === 409) {
        this.notifications.error(apiError.message);
        this.stale.emit();
        this.closed.emit(null);
        return;
      }
      const unmatched = applyServerErrors(this.form(), apiError);
      if (unmatched.length > 0 || Object.keys(apiError.fields).length === 0) {
        this.formError.set(unmatched.join(' ') || apiError.message);
      }
      focusFirstInvalid(this.host.nativeElement, this.injector);
    }
  }

  /** Body of the request: trimmed text, empty optional dates as null. */
  private body(kind: EntryKind): Record<string, string | null> {
    const raw = this.form().getRawValue();
    const body: Record<string, string | null> = {};
    for (const field of FIELDS[kind]) {
      const value = raw[field].trim();
      body[field] = INPUT_TYPE[field] && value === '' ? null : value;
    }
    return body;
  }

  private send(edit: EntryEdit): Promise<RecordEntry> {
    const body = this.body(edit.kind);
    const patient_id = this.patientId();
    const context = silentErrors();
    const entry = edit.entry;
    switch (edit.kind) {
      case 'antecedent': {
        const fields = body as unknown as Antecedent;
        return entry
          ? this.api.invoke(
              antecedentsPartialUpdate,
              { id: entry.id, body: { ...fields, version: entry.version } },
              context,
            )
          : this.api.invoke(antecedentsCreate, { patient_id, body: fields }, context);
      }
      case 'allergy': {
        const fields = body as unknown as Allergy;
        return entry
          ? this.api.invoke(
              allergiesPartialUpdate,
              { id: entry.id, body: { ...fields, version: entry.version } },
              context,
            )
          : this.api.invoke(allergiesCreate, { patient_id, body: fields }, context);
      }
      case 'treatment': {
        const fields = body as unknown as CurrentTreatment;
        return entry
          ? this.api.invoke(
              treatmentsPartialUpdate,
              { id: entry.id, body: { ...fields, version: entry.version } },
              context,
            )
          : this.api.invoke(treatmentsCreate, { patient_id, body: fields }, context);
      }
    }
  }
}
