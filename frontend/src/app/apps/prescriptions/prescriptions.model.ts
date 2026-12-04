import { AbstractControl, FormControl, FormGroup, ValidatorFn } from '@angular/forms';

import { AllergyAlert } from '../../core/api/models/allergy-alert';
import { DocumentIssueRequest } from '../../core/api/models/document-issue-request';
import { DocumentIssueTypeEnum } from '../../core/api/models/document-issue-type-enum';
import { LineInputRequest } from '../../core/api/models/line-input-request';
import { Medication } from '../../core/api/models/medication';
import { Prescription } from '../../core/api/models/prescription';
import { PrescriptionLine } from '../../core/api/models/prescription-line';
import { PrescriptionLineInputRequest } from '../../core/api/models/prescription-line-input-request';
import { TemplateLine } from '../../core/api/models/template-line';
import { fr } from '../../i18n/fr';
import { AutocompleteOption } from '../../ui/forms/autocomplete';
import { StatusOption as StepOption } from '../../ui/form-view/status-control';
import { StatusOption } from '../../ui/list-view/list-view.model';

const text = fr.pages.prescriptions;

/** Limits of the API (EF-39): 30 lines, 1–365 days, quantity 1–999. */
export const MAX_LINES = 30;
export const MAX_DURATION_DAYS = 365;
export const MAX_QUANTITY = 999;
/** RG-18 / D-52: a justification counts at least 10 characters after trimming. */
export const MIN_JUSTIFICATION = 10;
export const MAX_SICK_LEAVE_DAYS = 365;

export const prescriptionUrl = (id: string): string => `/apps/prescriptions/${id}`;
export const consultationUrl = (id: string): string => `/apps/consultations/${id}`;

/** Statusbar « Brouillon › Validée »; a cancelled prescription shows a banner instead. */
export const PRESCRIPTION_STEPS: readonly StepOption[] = [
  { value: 'draft', label: text.statuses.draft },
  { value: 'validated', label: text.statuses.validated },
];

/** Status column of the lists (labels and tones). */
export const PRESCRIPTION_STATUSES: Readonly<Record<string, StatusOption>> = {
  draft: { label: text.statuses.draft, tone: 'info' },
  validated: { label: text.statuses.validated, tone: 'success' },
  cancelled: { label: text.statuses.cancelled, tone: 'neutral' },
};

/** « Ordonnance ORD-2026-00012 », or « Ordonnance brouillon » before validation. */
export function prescriptionLabel(prescription: Pick<Prescription, 'number'>): string {
  return prescription.number ? text.numbered(prescription.number) : text.draftTitle;
}

// --- Line editor (EF-39) -------------------------------------------------------------------

export interface LineFormValue {
  /** What the input shows: the catalog medication's label or the free label. */
  readonly text: string;
  /** Catalog medication chosen in the suggestions; `null` = free text. */
  readonly medication: string | null;
  readonly dosage: string;
  readonly form: string;
  readonly posology: string;
  readonly duration: string;
  readonly quantity: string;
  /**
   * RG-18: kept from the server and sent again with the line; the editor clears it as soon
   * as the line's medication changes.
   */
  readonly justification: string;
}

export type LineForm = FormGroup<{
  text: FormControl<string>;
  medication: FormControl<string | null>;
  dosage: FormControl<string>;
  form: FormControl<string>;
  posology: FormControl<string>;
  duration: FormControl<string>;
  quantity: FormControl<string>;
  justification: FormControl<string>;
}>;

/** Required, with its own French sentence (shown by `controlError`). */
export function requiredWith(message: string): ValidatorFn {
  return (control: AbstractControl) => (String(control.value ?? '').trim() ? null : { message });
}

/** Optional whole number between `min` and `max` (an empty value passes). */
export function integerRange(min: number, max: number, message: string): ValidatorFn {
  return (control: AbstractControl) => {
    const raw = String(control.value ?? '').trim();
    if (!raw) return null;
    if (!/^\d+$/.test(raw)) return { integer: text.lines.wholeNumber };
    const value = Number(raw);
    return value < min || value > max ? { range: message } : null;
  };
}

export const EMPTY_LINE: LineFormValue = {
  text: '',
  medication: null,
  dosage: '',
  form: '',
  posology: '',
  duration: '',
  quantity: '1',
  justification: '',
};

export function lineForm(value: LineFormValue = EMPTY_LINE): LineForm {
  return new FormGroup({
    text: new FormControl(value.text, {
      nonNullable: true,
      validators: [requiredWith(text.lines.medicationRequired)],
    }),
    medication: new FormControl<string | null>(value.medication),
    dosage: new FormControl(value.dosage, { nonNullable: true }),
    form: new FormControl(value.form, { nonNullable: true }),
    posology: new FormControl(value.posology, {
      nonNullable: true,
      validators: [requiredWith(fr.validation.required)],
    }),
    duration: new FormControl(value.duration, {
      nonNullable: true,
      validators: [integerRange(1, MAX_DURATION_DAYS, text.lines.durationRange)],
    }),
    quantity: new FormControl(value.quantity, {
      nonNullable: true,
      validators: [
        requiredWith(fr.validation.required),
        integerRange(1, MAX_QUANTITY, text.lines.quantityRange),
      ],
    }),
    justification: new FormControl(value.justification, { nonNullable: true }),
  });
}

/** A stored line (prescription or favorite) as the editor shows it. */
export function lineValueOf(line: PrescriptionLine | TemplateLine): LineFormValue {
  return {
    text: line.medication ? (line.medication_name ?? line.display_name) : line.label,
    medication: line.medication,
    dosage: line.dosage,
    form: line.form,
    posology: line.posology,
    duration: line.duration_days === null ? '' : String(line.duration_days),
    quantity: String(line.quantity),
    justification: 'override_justification' in line ? line.override_justification : '',
  };
}

/** One line for a favorite (EF-39): catalog medication or free label, never a justification. */
export function templateLineRequest(value: LineFormValue): LineInputRequest {
  const duration = value.duration.trim();
  return {
    ...(value.medication
      ? { medication: value.medication, label: '' }
      : { medication: null, label: value.text.trim() }),
    dosage: value.dosage.trim(),
    form: value.form.trim(),
    posology: value.posology.trim(),
    duration_days: duration ? Number(duration) : null,
    quantity: Number(value.quantity.trim() || '1'),
  };
}

/** One line of the draft save; the justification travels only when there is one (RG-18). */
export function lineRequest(value: LineFormValue): PrescriptionLineInputRequest {
  const justification = value.justification.trim();
  return {
    ...templateLineRequest(value),
    ...(justification ? { override_justification: justification } : {}),
  };
}

/** A catalog entry in the suggestions: « Amoxicilline 500 mg » · « gélule · Pénicillines ». */
export function medicationOption(medication: Medication): AutocompleteOption<Medication> {
  const label = [medication.dci, medication.strength].filter(Boolean).join(' ');
  const hint = [medication.form, medication.therapeutic_class, medication.brand_name]
    .filter(Boolean)
    .join(' · ');
  return { id: medication.id, label, hint, value: medication };
}

/** Line name as the user reads it in a dialog (« Ligne 2 » when it has no text yet). */
export function lineName(value: Pick<LineFormValue, 'text'>, index: number): string {
  return value.text.trim() || text.lines.line(index + 1);
}

// --- Allergy alert (EF-40, RG-18) ---------------------------------------------------------

/** French message when a justification is too short, else `null` (D-52: trimmed length). */
export function justificationError(value: string): string | null {
  return value.trim().length >= MIN_JUSTIFICATION ? null : text.allergy.tooShort;
}

/** The alerts of each line index. */
export function alertsByLine(alerts: readonly AllergyAlert[]): Map<number, AllergyAlert[]> {
  const result = new Map<number, AllergyAlert[]>();
  for (const alert of alerts) {
    const list = result.get(alert.line) ?? [];
    list.push(alert);
    result.set(alert.line, list);
  }
  return result;
}

/** The `alerts` of a 409 `allergy_alert` body, kept only when well formed. */
export function alertsOf(extra: Readonly<Record<string, unknown>>): AllergyAlert[] {
  const raw = extra['alerts'];
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is AllergyAlert =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as AllergyAlert).line === 'number' &&
      typeof (item as AllergyAlert).substance === 'string',
  );
}

export function matchedOnLabel(alert: Pick<AllergyAlert, 'matched_on'>): string {
  return text.matchedOn[alert.matched_on];
}

// --- Certificates and letters (EF-42) -----------------------------------------------------

export const DOCUMENT_TYPES: readonly DocumentIssueTypeEnum[] = [
  'certificate_aptitude',
  'certificate_sick_leave',
  'referral_letter',
];

export interface DocumentFormValue {
  readonly type: DocumentIssueTypeEnum;
  readonly purpose: string;
  readonly leaveStart: string;
  readonly leaveDays: string;
  readonly recipient: string;
  readonly body: string;
}

/** The fields each template needs (EF-42), the others are not sent. */
export function documentRequest(value: DocumentFormValue): DocumentIssueRequest {
  const body = value.body.trim();
  switch (value.type) {
    case 'certificate_aptitude':
      return { type: value.type, purpose: value.purpose.trim(), body };
    case 'certificate_sick_leave':
      return {
        type: value.type,
        leave_start: value.leaveStart || null,
        leave_days: value.leaveDays.trim() ? Number(value.leaveDays.trim()) : null,
        body,
      };
    case 'referral_letter':
      return { type: value.type, recipient: value.recipient.trim(), body };
  }
}

/** Which fields of the document form are required for a template. */
export function requiredDocumentFields(
  type: DocumentIssueTypeEnum,
): readonly (keyof DocumentFormValue)[] {
  switch (type) {
    case 'certificate_aptitude':
      return ['purpose'];
    case 'certificate_sick_leave':
      return ['leaveStart', 'leaveDays'];
    case 'referral_letter':
      return ['recipient', 'body'];
  }
}
