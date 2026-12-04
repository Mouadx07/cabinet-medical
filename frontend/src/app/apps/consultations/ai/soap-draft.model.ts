import { Consultation } from '../../../core/api/models/consultation';
import { SoapConstantes } from '../../../core/api/models/soap-constantes';
import { SoapDraft } from '../../../core/api/models/soap-draft';
import { fr } from '../../../i18n/fr';
import {
  ConsultationFormValue,
  TEXT_FIELDS,
  TextField,
  VITAL_SPECS,
  VitalField,
  bloodPressureError,
  formValueOf,
  frenchNumber,
  parseVital,
  vitalError,
} from '../consultations.model';

const text = fr.pages.consultations;

/** The four SOAP sections of an IA-F1 draft (cahier §7.3), in reading order. */
export const SOAP_SECTIONS = ['subjectif', 'objectif', 'analyse', 'plan'] as const;
export type SoapSection = (typeof SOAP_SECTIONS)[number];

/** D-51: where an accepted section goes (its text replaces the field's text). */
export const SECTION_TARGET: Readonly<Record<SoapSection, TextField>> = {
  subjectif: 'anamnesis',
  objectif: 'examination',
  analyse: 'diagnosis',
  plan: 'plan',
};

/** The doctor's decision on one section of the draft (§7.2 step 6). */
export type SectionDecision = 'pending' | 'accepted' | 'rejected';

/** Text of a section, or null when the notes say nothing about it (T-33). */
export function sectionText(draft: SoapDraft, section: SoapSection): string | null {
  const value = section === 'objectif' ? draft.objectif.examen : draft[section];
  return value && value.trim() !== '' ? value : null;
}

/** Sections the doctor can accept (the others are null). */
export function availableSections(draft: SoapDraft): SoapSection[] {
  return SOAP_SECTIONS.filter((section) => sectionText(draft, section) !== null);
}

/** Vitals of the composed notes, in the screen's order (BMI is computed, not typed). */
const NOTE_VITALS: readonly VitalField[] = [
  'heart_rate',
  'temperature',
  'spo2',
  'weight',
  'height',
  'glycemia',
];

function vitalPart(field: VitalField, raw: string): string | null {
  if (parseVital(raw) === null || vitalError(field, raw)) return null;
  return `${text.ai.vitalNames[field]} ${frenchNumber(parseVital(raw))} ${VITAL_SPECS[field].unit}`;
}

/**
 * D-51: the « notes » sent to the AI are the EF-34 sections as displayed, one labelled line
 * each (empty ones left out), then one « Constantes » line with the valid vitals only.
 * Nothing that identifies the patient is on the form (IA-05).
 */
export function notesFromForm(value: ConsultationFormValue): string {
  const lines: string[] = [];
  const add = (label: string, raw: string): void => {
    const trimmed = raw.trim();
    if (trimmed !== '') lines.push(`${label} : ${trimmed}`);
  };
  add(text.notes.visitReason, value.visit_reason);
  add(text.notes.anamnesis, value.anamnesis);
  add(text.notes.examination, value.examination);
  const diagnosis = value.diagnosis.trim();
  const icd10 = value.icd10_code.trim();
  add(text.notes.diagnosis, icd10 ? `${diagnosis} (CIM-10 ${icd10})`.trim() : diagnosis);
  add(text.notes.plan, value.plan);

  const vitals: string[] = [];
  const bpValid =
    parseVital(value.systolic) !== null &&
    parseVital(value.diastolic) !== null &&
    !vitalError('systolic', value.systolic) &&
    !vitalError('diastolic', value.diastolic) &&
    !bloodPressureError(value.systolic, value.diastolic);
  if (bpValid) {
    vitals.push(
      `${text.ai.vitalNames.bp} ${parseVital(value.systolic)}/${parseVital(value.diastolic)} mmHg`,
    );
  }
  for (const field of NOTE_VITALS) {
    const part = vitalPart(field, value[field]);
    if (part) vitals.push(part);
  }
  if (vitals.length > 0) lines.push(`${text.vitals.heading} : ${vitals.join(', ')}`);
  return lines.join('\n');
}

/** « TA 145/92 mmHg, FC 78 bpm, … » of the extracted vitals (shown only, D-51), or null. */
export function constantesLine(constantes: SoapConstantes): string | null {
  const parts: string[] = [];
  const names = text.ai.vitalNames;
  if (constantes.ta_systolique !== null && constantes.ta_diastolique !== null) {
    parts.push(`${names.bp} ${constantes.ta_systolique}/${constantes.ta_diastolique} mmHg`);
  }
  const single: [number | null, string, string][] = [
    [constantes.fc, names.heart_rate, 'bpm'],
    [constantes.temperature, names.temperature, '°C'],
    [constantes.spo2, names.spo2, '%'],
    [constantes.poids, names.weight, 'kg'],
  ];
  for (const [value, name, unit] of single) {
    if (value !== null) parts.push(`${name} ${frenchNumber(value)} ${unit}`);
  }
  return parts.length > 0 ? parts.join(', ') : null;
}

/**
 * The fields accepted from an AI draft (RG-19). `ai_sections` is typed `any` by the
 * generated client: only known text fields are kept, without duplicates.
 */
export function aiSectionsOf(consultation: Pick<Consultation, 'ai_sections'>): TextField[] {
  const raw: unknown = consultation.ai_sections;
  if (!Array.isArray(raw)) return [];
  const known = new Set<string>(TEXT_FIELDS);
  return [...new Set(raw.filter((item): item is TextField => known.has(item as string)))];
}

/** 11 400 ms → « 11,4 s ». */
export function durationLabel(ms: number): string {
  return `${frenchNumber(Math.round(ms / 100) / 10)} s`;
}

/** The fields of the workspace autosave: the form plus the AI tags (RG-19). */
export type ConsultationDraftValue = ConsultationFormValue & {
  readonly ai_sections: readonly TextField[];
};

/** The autosave's saved value of a consultation (form fields and AI tags). */
export function draftValueOf(consultation: Consultation): ConsultationDraftValue {
  return { ...formValueOf(consultation), ai_sections: aiSectionsOf(consultation) };
}
