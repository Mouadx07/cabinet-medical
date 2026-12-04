import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

import { BloodPressure } from '../../core/api/models/blood-pressure';
import { Consultation } from '../../core/api/models/consultation';
import { PatchedConsultationUpdateRequest } from '../../core/api/models/patched-consultation-update-request';
import { fr } from '../../i18n/fr';
import { changedFields } from '../../ui/form-view/autosave';
import { TrendPoint } from '../../ui/vital-trend/vital-trend.model';
import { DIASTOLIC_ALERT, SYSTOLIC_ALERT } from '../patients/record/patient-record.model';

const text = fr.pages.consultations;

export const CONSULTATIONS_URL = '/apps/consultations';
export const NEW_CONSULTATION_URL = '/apps/consultations/nouvelle';
export const WAITING_ROOM_URL = '/apps/waiting-room';

export function consultationUrl(id: string): string {
  return `${CONSULTATIONS_URL}/${id}`;
}

// --- Vitals (EF-34, EF-35, RG-15) ---------------------------------------------------------

export type VitalField =
  | 'systolic'
  | 'diastolic'
  | 'heart_rate'
  | 'temperature'
  | 'weight'
  | 'height'
  | 'spo2'
  | 'glycemia';

export interface VitalSpec {
  readonly low: number;
  readonly high: number;
  readonly unit: string;
  /** Digits allowed after the decimal separator (the database column's scale). */
  readonly decimals: number;
}

/** RG-15 accepted ranges, same as the server (`consultations.models.VITAL_RANGES`). */
export const VITAL_SPECS: Readonly<Record<VitalField, VitalSpec>> = {
  systolic: { low: 50, high: 260, unit: 'mmHg', decimals: 0 },
  diastolic: { low: 30, high: 160, unit: 'mmHg', decimals: 0 },
  heart_rate: { low: 20, high: 250, unit: 'bpm', decimals: 0 },
  temperature: { low: 32, high: 43, unit: '°C', decimals: 1 },
  weight: { low: 0.5, high: 350, unit: 'kg', decimals: 2 },
  height: { low: 30, high: 250, unit: 'cm', decimals: 1 },
  spo2: { low: 50, high: 100, unit: '%', decimals: 0 },
  glycemia: { low: 0.2, high: 6, unit: 'g/L', decimals: 2 },
};

export const VITAL_FIELDS = Object.keys(VITAL_SPECS) as VitalField[];

/** Text sections of the note (EF-34), in the order of the screen. */
export const TEXT_FIELDS = [
  'visit_reason',
  'anamnesis',
  'examination',
  'diagnosis',
  'icd10_code',
  'plan',
] as const;
export type TextField = (typeof TEXT_FIELDS)[number];

/** Value of the workspace form: every field as typed (vitals keep the French comma). */
export type ConsultationFormValue = Record<VitalField | TextField, string>;

const NUMBER = /^\d+(?:[.,](\d+))?$/;

/** « 37,5 » → 37.5; empty → null; not a number → NaN. */
export function parseVital(raw: string | null | undefined): number | null {
  const value = (raw ?? '').trim();
  if (value === '') return null;
  return NUMBER.test(value) ? Number(value.replace(',', '.')) : Number.NaN;
}

/** 37.5 → « 37,5 » (French decimal comma); null → empty. */
export function frenchNumber(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const number = Number(value);
  return Number.isFinite(number) ? String(number).replace('.', ',') : '';
}

function decimalsOf(raw: string): number {
  return NUMBER.exec(raw.trim())?.[1]?.length ?? 0;
}

/** RG-15 range message, the same wording as the server's. */
export function rangeMessage(field: VitalField): string {
  const spec = VITAL_SPECS[field];
  return text.vitals.range(frenchNumber(spec.low), frenchNumber(spec.high), spec.unit);
}

/** Error of one vital as typed (number, scale, RG-15 range), or null. */
export function vitalError(field: VitalField, raw: string | null | undefined): string | null {
  const value = parseVital(raw);
  if (value === null) return null;
  if (Number.isNaN(value)) return text.vitals.number;
  const spec = VITAL_SPECS[field];
  if (decimalsOf(raw ?? '') > spec.decimals) return text.vitals.decimals(spec.decimals);
  return value < spec.low || value > spec.high ? rangeMessage(field) : null;
}

/** Angular validator of one vital (EF-35): the error carries its French sentence. */
export function vitalValidator(field: VitalField): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const error = vitalError(field, control.value as string);
    return error ? { vital: error } : null;
  };
}

/** RG-15 « systolique > diastolique », on the pair once both are valid numbers. */
export function bloodPressureError(systolic: string, diastolic: string): string | null {
  if (vitalError('systolic', systolic) || vitalError('diastolic', diastolic)) return null;
  const high = parseVital(systolic);
  const low = parseVital(diastolic);
  if (high === null || low === null) return null;
  return high > low ? null : text.vitals.systolicAbove;
}

/** Group validator of the form: sets `bp` on the group when systolic ≤ diastolic. */
export const bloodPressureValidator: ValidatorFn = (group) => {
  const error = bloodPressureError(
    (group.get('systolic')?.value as string) ?? '',
    (group.get('diastolic')?.value as string) ?? '',
  );
  return error ? { bp: error } : null;
};

/** RG-15 highlight: TA ≥ 140/90, température ≥ 38 °C, SpO2 < 94 %. */
const ABNORMAL: Partial<Record<VitalField, (value: number) => boolean>> = {
  systolic: (value) => value >= SYSTOLIC_ALERT,
  diastolic: (value) => value >= DIASTOLIC_ALERT,
  temperature: (value) => value >= 38,
  spo2: (value) => value < 94,
};

/** The vitals to highlight, live as typed (valid values only), in a stable order. */
export function abnormalVitals(value: Partial<ConsultationFormValue>): VitalField[] {
  return VITAL_FIELDS.filter((field) => {
    const rule = ABNORMAL[field];
    const raw = value[field];
    if (!rule || vitalError(field, raw)) return false;
    const number = parseVital(raw);
    return number !== null && rule(number);
  });
}

/** BMI preview (EF-34): kg / m², 2 decimals; the server computes the stored one. */
export function bmiPreview(weight: string, height: string): string {
  if (vitalError('weight', weight) || vitalError('height', height)) return '';
  const kg = parseVital(weight);
  const cm = parseVital(height);
  if (kg === null || cm === null) return '';
  const metres = cm / 100;
  return frenchNumber((Math.round((kg / (metres * metres)) * 100) / 100).toFixed(2));
}

// --- Form ↔ API ---------------------------------------------------------------------------

/** The form value of a consultation as saved. */
export function formValueOf(consultation: Consultation): ConsultationFormValue {
  const vitals = Object.fromEntries(
    VITAL_FIELDS.map((field) => [field, frenchNumber(consultation[field])]),
  ) as Record<VitalField, string>;
  const texts = Object.fromEntries(
    TEXT_FIELDS.map((field) => [field, consultation[field] ?? '']),
  ) as Record<TextField, string>;
  return { ...vitals, ...texts };
}

const INTEGER_FIELDS = new Set<VitalField>(['systolic', 'diastolic', 'heart_rate', 'spo2']);

/** One vital as the API takes it: integer, decimal string, or null. */
function apiVital(field: VitalField, raw: string): number | string | null {
  const value = parseVital(raw);
  if (value === null) return null;
  return INTEGER_FIELDS.has(field) ? value : String(value);
}

/**
 * The changes to autosave (EF-36): changed fields whose value is valid. Systolic and
 * diastolic go together or not at all, once the pair is valid (RG-15 systolic > diastolic
 * is checked by the server on the pair). Invalid fields stay unsaved until corrected.
 */
export function draftChanges(
  current: ConsultationFormValue,
  saved: ConsultationFormValue,
): Partial<ConsultationFormValue> {
  const changed = new Set(changedFields(current, saved));
  if (changed.has('systolic') || changed.has('diastolic')) {
    const pairValid =
      !vitalError('systolic', current.systolic) &&
      !vitalError('diastolic', current.diastolic) &&
      !bloodPressureError(current.systolic, current.diastolic);
    changed.delete('systolic');
    changed.delete('diastolic');
    if (pairValid) {
      changed.add('systolic');
      changed.add('diastolic');
    }
  }
  const changes: Partial<ConsultationFormValue> = {};
  for (const field of changed) {
    if (
      (VITAL_FIELDS as string[]).includes(field) &&
      vitalError(field as VitalField, current[field])
    ) {
      continue;
    }
    changes[field] = current[field];
  }
  return changes;
}

/**
 * The PATCH body of some changes (vitals converted to the API's types; `ai_sections`, the
 * fields accepted from an AI draft, goes as it is, RG-19).
 */
export function toPatch(
  changes: Partial<ConsultationFormValue> & { readonly ai_sections?: readonly TextField[] },
  version: number,
): PatchedConsultationUpdateRequest {
  const body: Record<string, unknown> = { version };
  for (const [field, raw] of Object.entries(changes) as [string, unknown][]) {
    body[field] = (VITAL_FIELDS as string[]).includes(field)
      ? apiVital(field as VitalField, typeof raw === 'string' ? raw : '')
      : raw;
  }
  return body as PatchedConsultationUpdateRequest;
}

// --- Blood-pressure trend (D-42) ----------------------------------------------------------

function sameInstant(a: string, b: string): boolean {
  return new Date(a).getTime() === new Date(b).getTime();
}

/** The patient's earlier readings: the current consultation's own point left out. */
export function earlierReadings(
  series: readonly BloodPressure[],
  consultationDate: string,
): BloodPressure[] {
  return series
    .filter((reading) => !sameInstant(reading.date, consultationDate))
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
}

/** Systolic trend: the earlier readings, then the value typed now (when valid). */
export function systolicPoints(
  earlier: readonly BloodPressure[],
  consultationDate: string,
  systolic: string,
): TrendPoint[] {
  const points = earlier.map((reading) => ({ date: reading.date, value: reading.systolic }));
  const now = vitalError('systolic', systolic) ? null : parseVital(systolic);
  return now === null ? points : [...points, { date: consultationDate, value: now }];
}

/** « il y a 6 mois », « il y a 12 jours », « aujourd’hui ». */
export function agoLabel(date: string, now: Date = new Date()): string {
  const then = new Date(date);
  const days = Math.floor((now.getTime() - then.getTime()) / 86_400_000);
  if (days < 1) return 'aujourd’hui';
  if (days < 31) return `il y a ${days} jour${days > 1 ? 's' : ''}`;
  const months = Math.floor(days / 30.44);
  if (months < 12) return `il y a ${months} mois`;
  const years = Math.floor(months / 12);
  return `il y a ${years} an${years > 1 ? 's' : ''}`;
}
