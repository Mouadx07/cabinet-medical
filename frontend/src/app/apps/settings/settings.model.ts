import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

import { SettingsActsList$Params } from '../../core/api/fn/settings/settings-acts-list';
import { SettingsAppointmentTypesList$Params } from '../../core/api/fn/settings/settings-appointment-types-list';
import { SettingsClosuresList$Params } from '../../core/api/fn/settings/settings-closures-list';
import { SettingsReimbursementRulesList$Params } from '../../core/api/fn/settings/settings-reimbursement-rules-list';
import { Act } from '../../core/api/models/act';
import { APPOINTMENT_COLOR_ENUM } from '../../core/api/models/appointment-color-enum-array';
import { AppointmentColorEnum } from '../../core/api/models/appointment-color-enum';
import { AppointmentType } from '../../core/api/models/appointment-type';
import { Closure } from '../../core/api/models/closure';
import { CLOSURE_KIND_ENUM } from '../../core/api/models/closure-kind-enum-array';
import { ClosureKindEnum } from '../../core/api/models/closure-kind-enum';
import { Doctor } from '../../core/api/models/doctor';
import { ORGANISM_ENUM } from '../../core/api/models/organism-enum-array';
import { OrganismEnum } from '../../core/api/models/organism-enum';
import { ReimbursementRule } from '../../core/api/models/reimbursement-rule';
import { fr } from '../../i18n/fr';
import { ControlPanelState, FilterOption } from '../../ui/control-panel/control-panel.state';
import { StatusOption as ControlStatusOption } from '../../ui/form-view/status-control';
import { formatPercent } from '../../ui/format/format';
import { ListColumn, StatusOption } from '../../ui/list-view/list-view.model';

const text = fr.pages.settings;

// --- URLs ------------------------------------------------------------------------------------

export const SETTINGS_URL = '/apps/settings';
export const HOURS_URL = `${SETTINGS_URL}/horaires`;
export const CLOSURES_URL = `${SETTINGS_URL}/fermetures`;
export const TYPES_URL = `${SETTINGS_URL}/types-rendez-vous`;
export const ACTS_URL = `${SETTINGS_URL}/actes`;
export const RULES_URL = `${SETTINGS_URL}/remboursements`;
export const DOCTORS_URL = `${SETTINGS_URL}/medecins`;

export const recordUrl = (base: string, record: Pick<{ id: string }, 'id'>): string =>
  `${base}/${record.id}`;
export const newUrl = (base: string): string => `${base}/new`;

// --- Shared ----------------------------------------------------------------------------------

/** Active / inactive record (acts, appointment types), with its colour (WCAG 1.4.1: the label
 * carries the meaning). */
export type ActiveStatus = 'active' | 'inactive';

export const ACTIVE_STATUSES: Readonly<Record<ActiveStatus, StatusOption>> = {
  active: { label: text.statuses.active, tone: 'success' },
  inactive: { label: text.statuses.inactive, tone: 'neutral' },
};

export const ACTIVE_OPTIONS: readonly ControlStatusOption[] = (['active', 'inactive'] as const).map(
  (value) => ({ value, label: ACTIVE_STATUSES[value].label }),
);

export const activeStatus = (record: { is_active: boolean }): ActiveStatus =>
  record.is_active ? 'active' : 'inactive';

const STATUS_PREFIX = 'status:';

const STATUS_FILTERS: readonly FilterOption[] = (['active', 'inactive'] as const).map((status) => ({
  id: STATUS_PREFIX + status,
  label: ACTIVE_STATUSES[status].label,
  group: text.statusGroup,
  exclusive: true,
}));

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

type ListState = Pick<ControlPanelState, 'search' | 'filters' | 'page'>;

function baseParams(state: ListState): { page: number; search?: string } {
  const search = state.search.at(-1);
  return search ? { page: state.page, search } : { page: state.page };
}

/** « 1 250,00 MAD » amounts are formatted by the list view; the API sends "1250.00". */
export const DECIMAL_PATTERN = /^\d{1,8}(?:[.,]\d{1,2})?$/;

/** "150,5" → "150.50" for the API. */
export function toApiDecimal(value: string): string {
  const [units, cents = ''] = value.trim().replace(',', '.').split('.');
  return `${Number(units)}.${cents.padEnd(2, '0')}`;
}

/** "150.00" → "150,00" for a French input. */
export function toInputDecimal(value: string): string {
  return value.replace('.', ',');
}

// --- Time (opening hours, EF-60) -------------------------------------------------------------

/** "09:00:00" (API) → "09:00" (`<input type="time">`); null → "". */
export function toInputTime(value: string | null | undefined): string {
  return value ? value.slice(0, 5) : '';
}

/** "" → null for the API. */
export function toApiTime(value: string): string | null {
  return value ? value : null;
}

interface DayValue {
  is_open: boolean;
  start: string;
  end: string;
  break_start: string;
  break_end: string;
}

/**
 * Errors of one day (§11 « Fin > début », break inside the hours), keyed by field — the
 * same rules as the server, so the user sees them before saving. Times are "HH:MM".
 */
export function dayErrors(day: DayValue): Partial<Record<keyof DayValue, string>> {
  const messages = text.hours.errors;
  if (!day.is_open) return {};
  const errors: Partial<Record<keyof DayValue, string>> = {};
  if (!day.start) errors.start = messages.required;
  if (!day.end) errors.end = messages.required;
  if (day.start && day.end && day.end <= day.start) errors.end = messages.endAfterStart;
  if (Object.keys(errors).length > 0) return errors;
  if (!day.break_start !== !day.break_end) {
    errors[day.break_start ? 'break_end' : 'break_start'] = messages.breakBoth;
  } else if (day.break_start && day.break_end) {
    if (day.break_end <= day.break_start) {
      errors.break_end = messages.breakEndAfterStart;
    } else if (!(day.start < day.break_start && day.break_end < day.end)) {
      errors.break_start = messages.breakInside;
    }
  }
  return errors;
}

/**
 * Validator of one time field of a day (`field`), reading its siblings: the message lands
 * under the field it concerns.
 */
export function dayFieldValidator(field: keyof DayValue): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const day = control.parent?.getRawValue() as DayValue | undefined;
    const message = day ? dayErrors(day)[field] : undefined;
    return message ? { day: message } : null;
  };
}

// --- Closures (EF-60) ------------------------------------------------------------------------

export const CLOSURE_KINDS: Readonly<Record<ClosureKindEnum, StatusOption>> = {
  holiday: { label: text.closures.kinds.holiday, tone: 'info' },
  closure: { label: text.closures.kinds.closure, tone: 'warning' },
  leave: { label: text.closures.kinds.leave, tone: 'neutral' },
};

export type ClosureStatus = 'active' | 'cancelled';

export const CLOSURE_STATUSES: Readonly<Record<ClosureStatus, StatusOption>> = {
  active: { label: text.closures.statuses.active, tone: 'success' },
  cancelled: { label: text.closures.statuses.cancelled, tone: 'neutral' },
};

export const closureStatus = (closure: Pick<Closure, 'is_active'>): ClosureStatus =>
  closure.is_active ? 'active' : 'cancelled';

const KIND_PREFIX = 'kind:';
const CLOSURE_STATUS_PREFIX = 'closure-status:';
const UPCOMING = 'upcoming';
const CLOSURE_STATUS_VALUES: readonly ClosureStatus[] = ['active', 'cancelled'];

export const CLOSURE_FILTERS: readonly FilterOption[] = [
  { id: UPCOMING, label: text.closures.upcoming, group: text.closures.whenGroup },
  ...CLOSURE_KIND_ENUM.map((kind) => ({
    id: KIND_PREFIX + kind,
    label: CLOSURE_KINDS[kind].label,
    group: text.closures.kindGroup,
    exclusive: true,
  })),
  ...CLOSURE_STATUS_VALUES.map((status) => ({
    id: CLOSURE_STATUS_PREFIX + status,
    label: CLOSURE_STATUSES[status].label,
    group: text.statusGroup,
    exclusive: true,
  })),
];

export function closuresListParams(state: ListState): SettingsClosuresList$Params {
  const params: SettingsClosuresList$Params = baseParams(state);
  const kind = lastValue(state.filters, KIND_PREFIX, CLOSURE_KIND_ENUM);
  const status = lastValue(state.filters, CLOSURE_STATUS_PREFIX, CLOSURE_STATUS_VALUES);
  if (kind) params.kind = kind;
  if (status) params.status = status;
  if (state.filters.includes(UPCOMING)) params.upcoming = true;
  return params;
}

export const doctorLabel = (closure: Pick<Closure, 'doctor_name'>): string =>
  closure.doctor_name ?? text.closures.wholeClinic;

export const CLOSURE_COLUMNS: readonly ListColumn<Closure>[] = [
  { key: 'reason', label: text.closures.columns.reason },
  {
    key: 'kind',
    label: text.closures.columns.kind,
    type: 'status',
    statuses: CLOSURE_KINDS,
  },
  { key: 'start_date', label: text.closures.columns.start, type: 'date' },
  { key: 'end_date', label: text.closures.columns.end, type: 'date' },
  { key: 'doctor', label: text.closures.columns.doctor, value: doctorLabel },
  {
    key: 'status',
    label: text.closures.columns.status,
    type: 'status',
    statuses: CLOSURE_STATUSES,
    value: closureStatus,
  },
];

// --- Appointment types (EF-61) ---------------------------------------------------------------

export const COLOR_LABELS: Readonly<Record<AppointmentColorEnum, string>> = text.types.colors;
export const COLORS = APPOINTMENT_COLOR_ENUM;

/** Tile colour pair of a type (tokens `--mc-tile-<tone>-tint|ink`, D-42; no hex). */
export function colorTokens(color: AppointmentColorEnum): { tint: string; ink: string } {
  return { tint: `var(--mc-tile-${color}-tint)`, ink: `var(--mc-tile-${color}-ink)` };
}

export const MIN_DURATION = 5;
export const MAX_DURATION = 120;
export const DURATION_STEP = 5;

/** EF-61 / RG-10: 5 to 120 min, on the 5-minute grid. */
export function durationValidator(control: AbstractControl): ValidationErrors | null {
  const value = control.value as number | null;
  if (value === null || (control.value as unknown) === '') return null;
  const valid =
    Number.isInteger(value) &&
    value >= MIN_DURATION &&
    value <= MAX_DURATION &&
    value % DURATION_STEP === 0;
  return valid ? null : { duration: text.types.durationError };
}

export const TYPE_FILTERS: readonly FilterOption[] = STATUS_FILTERS;

export function typesListParams(state: ListState): SettingsAppointmentTypesList$Params {
  const params: SettingsAppointmentTypesList$Params = baseParams(state);
  const status = lastValue(state.filters, STATUS_PREFIX, ['active', 'inactive'] as const);
  if (status) params.status = status;
  return params;
}

export const TYPE_COLUMNS: readonly ListColumn<AppointmentType>[] = [
  { key: 'label', label: text.types.columns.label },
  {
    key: 'default_duration',
    label: text.types.columns.duration,
    value: (row) => text.types.minutes(row.default_duration),
  },
  { key: 'color', label: text.types.columns.color, value: (row) => COLOR_LABELS[row.color] },
  {
    key: 'default_act',
    label: text.types.columns.act,
    value: (row) => row.default_act_label ?? '—',
    muted: true,
  },
  {
    key: 'status',
    label: text.types.columns.status,
    type: 'status',
    statuses: ACTIVE_STATUSES,
    value: activeStatus,
  },
];

// --- Acts (EF-45) ----------------------------------------------------------------------------

export const ACT_FILTERS: readonly FilterOption[] = STATUS_FILTERS;

export function actsListParams(state: ListState): SettingsActsList$Params {
  const params: SettingsActsList$Params = baseParams(state);
  const status = lastValue(state.filters, STATUS_PREFIX, ['active', 'inactive'] as const);
  if (status) params.status = status;
  return params;
}

export const ACT_COLUMNS: readonly ListColumn<Act>[] = [
  { key: 'code', label: text.acts.columns.code, muted: true },
  { key: 'label', label: text.acts.columns.label },
  { key: 'price', label: text.acts.columns.price, type: 'money' },
  {
    key: 'status',
    label: text.acts.columns.status,
    type: 'status',
    statuses: ACTIVE_STATUSES,
    value: activeStatus,
  },
];

export const actName = (act: Pick<Act, 'code' | 'label'>): string => `${act.code} — ${act.label}`;

// --- AMO reimbursement rules (EF-64, D-60) ------------------------------------------------

/** Organisms a rule may target (never « Aucune couverture »), labelled as on the patient file
 * (EF-63: OTHER is « Assurance privée »). */
export const RULE_ORGANISMS = ORGANISM_ENUM;
export const organismLabel = (organism: OrganismEnum): string =>
  fr.pages.patients.coverages[organism];

/** 0 to 100 with 2 decimals at most, « , » or « . » (same bounds as the server). */
export const RATE_PATTERN = /^(?:100(?:[.,]0{1,2})?|\d{1,2}(?:[.,]\d{1,2})?)$/;

export type RuleVerification = 'toVerify' | 'checked';
export const RULE_VERIFICATIONS: Readonly<Record<RuleVerification, StatusOption>> = {
  toVerify: { label: text.rules.verification.toVerify, tone: 'warning' },
  checked: { label: text.rules.verification.checked, tone: 'success' },
};
export const ruleVerification = (rule: Pick<ReimbursementRule, 'to_verify'>): RuleVerification =>
  rule.to_verify ? 'toVerify' : 'checked';

const ORGANISM_PREFIX = 'organism:';
const TO_VERIFY = 'to-verify';
export const RULE_FILTERS: readonly FilterOption[] = [
  { id: TO_VERIFY, label: text.rules.toVerifyFilter, group: text.rules.verifyGroup },
  ...RULE_ORGANISMS.map((organism) => ({
    id: ORGANISM_PREFIX + organism,
    label: organismLabel(organism),
    group: text.rules.organismGroup,
    exclusive: true,
  })),
  ...STATUS_FILTERS,
];

export function rulesListParams(state: ListState): SettingsReimbursementRulesList$Params {
  const params: SettingsReimbursementRulesList$Params = baseParams(state);
  const organism = lastValue(state.filters, ORGANISM_PREFIX, RULE_ORGANISMS);
  const status = lastValue(state.filters, STATUS_PREFIX, ['active', 'inactive'] as const);
  if (organism) params.organism = organism;
  if (status) params.status = status;
  if (state.filters.includes(TO_VERIFY)) params.to_verify = true;
  return params;
}

export const ruleName = (rule: Pick<ReimbursementRule, 'act_code' | 'organism'>): string =>
  `${rule.act_code} — ${organismLabel(rule.organism)}`;

export const RULE_COLUMNS: readonly ListColumn<ReimbursementRule>[] = [
  {
    key: 'act',
    label: text.rules.columns.act,
    value: (row) => `${row.act_code} — ${row.act_label}`,
  },
  {
    key: 'organism',
    label: text.rules.columns.organism,
    value: (row) => organismLabel(row.organism),
  },
  { key: 'base', label: text.rules.columns.base, type: 'money' },
  { key: 'rate', label: text.rules.columns.rate, value: (row) => formatPercent(row.rate) },
  {
    key: 'ald_rate',
    label: text.rules.columns.aldRate,
    value: (row) => formatPercent(row.ald_rate),
  },
  {
    key: 'verification',
    label: text.rules.columns.verification,
    type: 'status',
    statuses: RULE_VERIFICATIONS,
    value: ruleVerification,
  },
  {
    key: 'status',
    label: text.rules.columns.status,
    type: 'status',
    statuses: ACTIVE_STATUSES,
    value: activeStatus,
  },
];

// --- Doctors (D-09, EF-62) -------------------------------------------------------------------

const yesNo = (value: boolean): string => (value ? text.yes : text.no);

export const DOCTOR_COLUMNS: readonly ListColumn<Doctor>[] = [
  { key: 'full_name', label: text.doctors.columns.name, avatar: true },
  { key: 'email', label: text.doctors.columns.email, muted: true },
  { key: 'inpe', label: text.doctors.columns.inpe, value: (row) => row.inpe || '—' },
  {
    key: 'has_signature',
    label: text.doctors.columns.signature,
    value: (row) => yesNo(row.has_signature),
  },
  { key: 'has_stamp', label: text.doctors.columns.stamp, value: (row) => yesNo(row.has_stamp) },
];
