import { fr } from '../../i18n/fr';
import { EMPTY_VALUE, formatDate, formatDateTime } from '../format/format';
import { FieldDifference } from './stale-version-dialog';

/**
 * A field of the 409 comparison: its label, and how to show its value when the default
 * is not enough (money: `formatMoney`, a code: its French label), cahier §9.5.
 */
export interface CompareField {
  readonly label: string;
  readonly format?: (value: unknown) => string;
}

/** Fields of the comparison (field → label, or label + formatter), in display order. */
export type CompareFields = Readonly<Record<string, string | CompareField>>;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/**
 * Plain text of a form or API value for the 409 comparison table: dates JJ/MM/AAAA
 * (date-times in Africa/Casablanca), booleans Oui / Non, empty values « — » (§9.5).
 */
export function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return EMPTY_VALUE;
  if (typeof value === 'boolean') return value ? fr.formView.yes : fr.formView.no;
  if (typeof value === 'string' && DATE_ONLY.test(value)) return formatDate(value);
  if (typeof value === 'string' && DATE_TIME.test(value)) return formatDateTime(value);
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    return value.length === 0 ? EMPTY_VALUE : value.map((item) => displayValue(item)).join(', ');
  }
  return JSON.stringify(value);
}

/**
 * Fields (in the order of `labels`) whose value in the user's input differs from the
 * saved version of the record (RG-26 « comparer »). Only the listed fields are compared:
 * the screen decides which fields the user may see.
 */
export function fieldDifferences(
  mine: Readonly<Record<string, unknown>>,
  theirs: Readonly<Record<string, unknown>>,
  fields: CompareFields,
): FieldDifference[] {
  const rows: FieldDifference[] = [];
  for (const [field, spec] of Object.entries(fields)) {
    const { label, format } = typeof spec === 'string' ? { label: spec, format: undefined } : spec;
    const show = (value: unknown): string =>
      format && value !== null && value !== undefined && value !== ''
        ? format(value)
        : displayValue(value);
    const a = show(mine[field]);
    const b = show(theirs[field]);
    if (a !== b) {
      rows.push({ field, label, mine: a, theirs: b });
    }
  }
  return rows;
}

/** Same value (deep, JSON-like): the input did not change while the save was pending. */
export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
