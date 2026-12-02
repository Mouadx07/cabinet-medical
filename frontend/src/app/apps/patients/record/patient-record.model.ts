import { Allergy } from '../../../core/api/models/allergy';
import { Antecedent } from '../../../core/api/models/antecedent';
import { AntecedentsByType } from '../../../core/api/models/antecedents-by-type';
import { AllergySeverityEnum } from '../../../core/api/models/allergy-severity-enum';
import { BloodPressure } from '../../../core/api/models/blood-pressure';
import { CurrentTreatment } from '../../../core/api/models/current-treatment';
import { MedicalRecord } from '../../../core/api/models/medical-record';
import { VitalValue } from '../../../core/api/models/vital-value';
import { fr } from '../../../i18n/fr';
import { ChartSeries, ChartThreshold } from '../../../ui/charts/line-chart.model';
import { AllergyChip } from '../../../ui/patient-identity-bar/patient-identity-bar';
import { TrendPoint } from '../../../ui/vital-trend/vital-trend.model';

const text = fr.pages.patients.record;

// --- Attachments (EF-24) ------------------------------------------------------------------

/** 10 Mo, as the API counts it (`MAX_ATTACHMENT_BYTES`). */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const ATTACHMENT_TYPES: Readonly<Record<string, readonly string[]>> = {
  '.pdf': ['application/pdf'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.png': ['image/png'],
};

/** `accept` of the file input. */
export const ATTACHMENT_ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

/**
 * Client-side check of a chosen attachment (EF-24): PDF, JPG or PNG of 10 Mo at most, not
 * empty. Returns the French message to show, or null. The API checks the real type again.
 */
export function attachmentError(file: Pick<File, 'name' | 'size' | 'type'>): string | null {
  const dot = file.name.lastIndexOf('.');
  const extension = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
  const types = ATTACHMENT_TYPES[extension];
  if (!types || (file.type !== '' && !types.includes(file.type))) {
    return text.documents.invalidType;
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return text.documents.tooLarge;
  }
  if (file.size === 0) {
    return text.documents.emptyFile;
  }
  return null;
}

/** « 2,4 Mo » / « 830 Ko ». */
export function fileSize(bytes: number): string {
  const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
  if (bytes >= 1024 * 1024) return `${number.format(bytes / (1024 * 1024))} Mo`;
  return `${number.format(Math.max(1, Math.round(bytes / 1024)))} Ko`;
}

// --- Allergies (EF-20) --------------------------------------------------------------------

export function allergyLabel(allergy: Pick<Allergy, 'substance' | 'severity'>): string {
  return `${allergy.substance} · ${text.severityShort[allergy.severity]}`;
}

const SEVERITY_ORDER: Readonly<Record<AllergySeverityEnum, number>> = {
  severe: 0,
  moderate: 1,
  mild: 2,
};

/** Red chips of the identity bar, most severe first. */
export function allergyChips(allergies: readonly Allergy[]): AllergyChip[] {
  return allergies
    .filter((allergy) => !allergy.is_archived)
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
    .map((allergy) => ({ label: allergyLabel(allergy), severe: allergy.severity === 'severe' }));
}

// --- Vital signs (EF-23, RG-15) -----------------------------------------------------------

/** RG-15 highlight of the blood pressure: TA ≥ 140/90, i.e. systolic ≥ 140 OR diastolic ≥ 90. */
export const SYSTOLIC_ALERT = 140;
export const DIASTOLIC_ALERT = 90;

export function bpAbnormal(reading: Pick<BloodPressure, 'systolic' | 'diastolic'>): boolean {
  return reading.systolic >= SYSTOLIC_ALERT || reading.diastolic >= DIASTOLIC_ALERT;
}

function byDate<T extends { date: string }>(points: readonly T[]): T[] {
  return [...points].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
}

/** Latest blood pressure, or null. */
export function latestBp(series: readonly BloodPressure[]): BloodPressure | null {
  return byDate(series).at(-1) ?? null;
}

export function systolicTrend(series: readonly BloodPressure[]): TrendPoint[] {
  return byDate(series).map((reading) => ({ date: reading.date, value: reading.systolic }));
}

function values(points: readonly VitalValue[]): { date: string; value: number }[] {
  return byDate(points)
    .map((point) => ({ date: point.date, value: Number(point.value) }))
    .filter((point) => Number.isFinite(point.value));
}

export function singleSeries(name: string, points: readonly VitalValue[]): readonly ChartSeries[] {
  return [{ name, tone: 'primary', points: values(points) }];
}

export function bpSeries(series: readonly BloodPressure[]): readonly ChartSeries[] {
  const sorted = byDate(series);
  return [
    {
      name: text.vitals.systolic,
      tone: 'primary',
      points: sorted.map((r) => ({ date: r.date, value: r.systolic })),
    },
    {
      name: text.vitals.diastolic,
      tone: 'info',
      points: sorted.map((r) => ({ date: r.date, value: r.diastolic })),
    },
  ];
}

/** Dashed thresholds of the TA curve (RG-15); weight, BMI and glycemia have none. */
export const BP_THRESHOLDS: readonly ChartThreshold[] = [
  { value: SYSTOLIC_ALERT, label: `${SYSTOLIC_ALERT} mmHg` },
  { value: DIASTOLIC_ALERT, label: `${DIASTOLIC_ALERT} mmHg` },
];

// --- Downloads ----------------------------------------------------------------------------

/** Saves a blob under `fileName` (export, attachment): a temporary object URL, revoked. */
export function saveBlob(blob: Blob, fileName: string, doc: Document = document): void {
  const url = URL.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  doc.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

// --- Local update of the record after a save or an archive ---------------------------------

/** The record with `entry` added or replaced in its list (no reload, no new audit event). */
export function withEntry(
  record: MedicalRecord,
  kind: 'antecedent' | 'allergy' | 'treatment',
  entry: Antecedent | Allergy | CurrentTreatment,
): MedicalRecord {
  const upsert = <T extends { id: string }>(list: readonly T[], item: T): T[] =>
    list.some((current) => current.id === item.id)
      ? list.map((current) => (current.id === item.id ? item : current))
      : [...list, item];
  if (kind === 'allergy') {
    return { ...record, allergies: upsert(record.allergies, entry as Allergy) };
  }
  if (kind === 'treatment') {
    return { ...record, treatments: upsert(record.treatments, entry as CurrentTreatment) };
  }
  const antecedent = entry as Antecedent;
  const groups = Object.fromEntries(
    Object.entries(record.antecedents).map(([type, list]) => [
      type,
      (list as Antecedent[]).filter((item) => item.id !== antecedent.id),
    ]),
  ) as unknown as AntecedentsByType;
  groups[antecedent.type] = [...groups[antecedent.type], antecedent];
  return { ...record, antecedents: groups };
}
