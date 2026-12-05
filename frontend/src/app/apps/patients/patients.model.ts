import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

import { PatientsList$Params } from '../../core/api/fn/patients/patients-list';
import { COVERAGE_ORGANISM_ENUM } from '../../core/api/models/coverage-organism-enum-array';
import { CoverageOrganismEnum } from '../../core/api/models/coverage-organism-enum';
import { Patient } from '../../core/api/models/patient';
import { PatientCounts } from '../../core/api/models/patient-counts';
import { PATIENT_STATUS_ENUM } from '../../core/api/models/patient-status-enum-array';
import { PatientStatusEnum } from '../../core/api/models/patient-status-enum';
import { SexEnum } from '../../core/api/models/sex-enum';
import { fr } from '../../i18n/fr';
import { ControlPanelState, FilterOption } from '../../ui/control-panel/control-panel.state';
import { StatusOption as ControlStatusOption } from '../../ui/form-view/status-control';
import { TIME_ZONE, formatPhone } from '../../ui/format/format';
import { KanbanColumn, KanbanTone } from '../../ui/kanban-view/kanban-view.model';
import {
  ListColumn,
  SortState,
  StatusOption,
  listQueryParams,
} from '../../ui/list-view/list-view.model';

const text = fr.pages.patients;

export const PATIENTS_URL = '/apps/patients';
export const NEW_PATIENT_URL = '/apps/patients/new';
export const ARCHIVED_PATIENTS_URL = '/apps/patients/archives';
export const MERGE_PATIENTS_URL = '/apps/patients/doublons';

export function patientUrl(patient: Pick<Patient, 'id'>): string {
  return `${PATIENTS_URL}/${patient.id}`;
}

export function patientName(patient: Pick<Patient, 'first_name' | 'last_name'>): string {
  return `${patient.first_name} ${patient.last_name}`.trim();
}

export function ageLabel(age: number): string {
  return text.age(age);
}

export function sexLabel(sex: SexEnum): string {
  return text.sexes[sex];
}

export function coverageLabel(coverage: CoverageOrganismEnum): string {
  return text.coverages[coverage];
}

/** Status of a file (EF-16, EF-17); the label carries the meaning (WCAG 1.4.1). */
export const PATIENT_STATUSES: Readonly<Record<PatientStatusEnum, StatusOption>> = {
  active: { label: text.statuses.active, tone: 'success' },
  archived: { label: text.statuses.archived, tone: 'neutral' },
  merged: { label: text.statuses.merged, tone: 'info' },
};

/**
 * Segmented status control of the patient form (cahier §9.3: ≤ 3 states). Actif and Archivé
 * only: a merged file is final (EF-16) and the mockup's « À suivre » is not in the cahier
 * (owner decision, 1 Dec 2026).
 */
export const STATUS_OPTIONS: readonly ControlStatusOption[] = (['active', 'archived'] as const).map(
  (status) => ({ value: status, label: PATIENT_STATUSES[status].label }),
);

/** Endpoint behind a status change of a file (EF-17). */
export type PatientAction = 'archive' | 'restore';

export function actionFor(from: PatientStatusEnum, to: string): PatientAction | null {
  if (from === 'active' && to === 'archived') return 'archive';
  if (from === 'archived' && to === 'active') return 'restore';
  return null;
}

export function allowedStatuses(patient: Pick<Patient, 'status'>): PatientStatusEnum[] {
  if (patient.status === 'active') return ['archived'];
  if (patient.status === 'archived') return ['active'];
  return [];
}

const COVERAGE_FILTER_PREFIX = 'coverage:';
const STATUS_FILTER_PREFIX = 'status:';

/** Coverage filters (EF-15), one value at a time (single-value API). */
export const COVERAGE_FILTERS: readonly FilterOption[] = COVERAGE_ORGANISM_ENUM.map((coverage) => ({
  id: COVERAGE_FILTER_PREFIX + coverage,
  label: coverageLabel(coverage),
  group: text.coverageGroup,
  exclusive: true,
}));

/**
 * Control-panel filters of the main list (EF-15): status and coverage. Without a status
 * filter the API lists active files only (EF-17); « Archivé » and « Fusionné » show the others.
 */
export const PATIENT_FILTERS: readonly FilterOption[] = [
  ...PATIENT_STATUS_ENUM.map((status) => ({
    id: STATUS_FILTER_PREFIX + status,
    label: PATIENT_STATUSES[status].label,
    group: text.statusGroup,
    exclusive: true,
  })),
  ...COVERAGE_FILTERS,
];

/** Columns of the patient list (EF-15: sortable columns). */
export const PATIENT_COLUMNS: readonly ListColumn<Patient>[] = [
  {
    key: 'name',
    label: text.columns.name,
    avatar: true,
    sortable: true,
    sortField: 'last_name',
    value: (patient) => patientName(patient),
  },
  {
    key: 'file_number',
    label: text.columns.fileNumber,
    muted: true,
    sortable: true,
  },
  {
    key: 'age',
    label: text.columns.age,
    sortable: true,
    // The API sorts by birth date: a younger patient has a later one (see patientsListParams).
    sortField: 'birth_date',
    value: (patient) => ageLabel(patient.age),
  },
  { key: 'phone', label: text.columns.phone, muted: true, value: (p) => formatPhone(p.phone) },
  {
    key: 'coverage_organism',
    label: text.columns.coverage,
    value: (patient) => coverageLabel(patient.coverage_organism),
  },
  {
    key: 'balance_due',
    label: text.columns.balance,
    type: 'money',
    // Absent for a role that does not see invoices (RG-30 style): the cell stays empty.
    value: (patient) => (patient as { balance_due?: string }).balance_due ?? null,
  },
  { key: 'status', label: text.columns.status, type: 'status', statuses: PATIENT_STATUSES },
];

type Ordering = NonNullable<PatientsList$Params['ordering']>[number];

function invert(ordering: string): string {
  return ordering.startsWith('-') ? ordering.slice(1) : `-${ordering}`;
}

function lastValue<T extends string>(
  filters: readonly string[],
  prefix: string,
  allowed: readonly T[],
): T | undefined {
  return filters
    .filter((id) => id.startsWith(prefix))
    .map((id) => id.slice(prefix.length) as T)
    .filter((value) => allowed.includes(value))
    .at(-1);
}

/**
 * API query of the patient list (EF-14, EF-15, EF-17): one search term, one coverage, sort,
 * 25 per page (D-05). The « Archivés » screen asks for archived files; the main list leaves
 * the status out, so the API shows active files only (EF-17 default).
 */
export function patientsListParams(
  state: Pick<ControlPanelState, 'search' | 'filters' | 'page'>,
  sort: SortState | null,
  archived: boolean,
): PatientsList$Params {
  const base = listQueryParams(state, sort, PATIENT_COLUMNS);
  const params: PatientsList$Params = { page: base.page };
  if (base.ordering) {
    // Age ascending = birth date descending.
    const ordering = sort?.field === 'age' ? invert(base.ordering) : base.ordering;
    params.ordering = [ordering as Ordering];
  }
  const search = state.search.at(-1);
  if (search) params.search = search;
  const coverage = lastValue(state.filters, COVERAGE_FILTER_PREFIX, COVERAGE_ORGANISM_ENUM);
  if (coverage) params.coverage_organism = coverage;
  const status = archived
    ? 'archived'
    : lastValue(state.filters, STATUS_FILTER_PREFIX, PATIENT_STATUS_ENUM);
  if (status) params.status = status;
  return params;
}

const COVERAGE_TONES: Readonly<Record<CoverageOrganismEnum, KanbanTone>> = {
  CNSS: 'primary',
  CNOPS: 'info',
  AMO_TADAMON: 'accent',
  OTHER: 'warning',
  NONE: 'neutral',
};

export function coverageTone(coverage: CoverageOrganismEnum): KanbanTone {
  return COVERAGE_TONES[coverage];
}

/** Kanban columns (cahier §9.3): one per coverage organism, no drag (nothing to change). */
export const KANBAN_COLUMNS: readonly KanbanColumn[] = (
  ['CNSS', 'CNOPS', 'AMO_TADAMON', 'OTHER', 'NONE'] as const
).map((coverage) => ({
  key: coverage,
  label: coverageLabel(coverage),
  tone: coverageTone(coverage),
}));

/** One smart counter of the patient form (cahier §9.3, EF-18). */
export interface PatientCounter {
  readonly key: keyof PatientCounts | 'balance';
  readonly label: string;
  readonly count: number;
  /** « Solde dû » (EF-18, EF-50): a MAD amount instead of a count. */
  readonly amount?: string;
  readonly link: string;
  readonly queryParams: Readonly<Record<string, string>>;
}

const COUNTER_LINKS: Readonly<Record<keyof PatientCounts, string>> = {
  appointments: '/apps/agenda',
  consultations: '/apps/consultations',
  documents: '/apps/prescriptions',
  invoices: '/apps/billing',
};

const COUNTER_ORDER: readonly (keyof PatientCounts)[] = [
  'appointments',
  'consultations',
  'documents',
  'invoices',
];

/**
 * Counters to show: only the keys the API sent. A role that may not see a count gets no key
 * at all (RG-30: consultations and documents are clinical, absent for the secretary).
 */
export function patientCounters(
  patient: Pick<Patient, 'id'> & { balance_due?: string },
  counts: PatientCounts,
): PatientCounter[] {
  const counters: PatientCounter[] = COUNTER_ORDER.filter(
    (key) => typeof counts[key] === 'number',
  ).map((key) => ({
    key,
    label: text.counters[key],
    count: counts[key] as number,
    link: COUNTER_LINKS[key],
    queryParams: { patient: patient.id },
  }));
  // « Solde dû » only for a role that sees invoices: the API leaves the field out otherwise.
  if (typeof patient.balance_due === 'string') {
    counters.push({
      key: 'balance',
      label: text.counters.balance,
      count: 0,
      amount: patient.balance_due,
      link: COUNTER_LINKS.invoices,
      queryParams: { patient: patient.id },
    });
  }
  return counters;
}

// --- Client-side checks (RG-06). The server stays the authority. -------------------------

export const CIN_PATTERN = /^[A-Z]{1,2}\d{1,6}$/;
export const PHONE_PATTERN = /^(\+212|0)[5-7]\d{8}$/;
const MAX_AGE_YEARS = 120;

/** Same normalization as the API: no spaces, upper case. */
export function normalizeCin(value: string): string {
  return value.replace(/\s+/g, '').toUpperCase();
}

/** Same normalization as the API: no spaces, dots or dashes. */
export function normalizePhone(value: string): string {
  return value.replace(/[\s.-]+/g, '');
}

/** Today in Africa/Casablanca, as `AAAA-MM-JJ` (the dates of the API). */
export function todayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function emptyValue(control: AbstractControl): boolean {
  return control.value === null || control.value === undefined || control.value === '';
}

export const cinValidator: ValidatorFn = (control): ValidationErrors | null =>
  emptyValue(control) || CIN_PATTERN.test(normalizeCin(String(control.value)))
    ? null
    : { cin: text.errors.cin };

export const phoneValidator: ValidatorFn = (control): ValidationErrors | null =>
  emptyValue(control) || PHONE_PATTERN.test(normalizePhone(String(control.value)))
    ? null
    : { phone: text.errors.phone };

/** RG-06: neither in the future nor more than 120 years ago. */
export function birthDateValidator(today: () => string = todayIso): ValidatorFn {
  return (control): ValidationErrors | null => {
    if (emptyValue(control)) return null;
    const value = String(control.value);
    const now = today();
    if (value > now) return { birthFuture: text.errors.birthFuture };
    const oldest = `${Number(now.slice(0, 4)) - MAX_AGE_YEARS}${now.slice(4)}`;
    if (value < oldest) return { birthTooOld: text.errors.birthTooOld };
    return null;
  };
}
