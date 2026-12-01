import { Observable } from 'rxjs';

import { fr } from '../../i18n/fr';
import { EMPTY_VALUE, formatDate, formatDateTime, formatTime } from '../format/format';

/**
 * Data of the chatter (cahier §9.3, D-07, D-12, D-13). Same shape as the `ChatterPage` /
 * `ChatterEntry` schemas of `GET/POST /api/chatter/<slug>/<uuid>` (backend/audit), so the
 * generated client types are assignable to it. The kit never builds a URL: each screen
 * passes a `ChatterSource` made of its generated client functions.
 */
export interface ChatterAuthor {
  readonly id: string;
  readonly name: string;
}

/** One tracked field. `old` / `new` are absent for a clinical field (D-13). */
export interface ChatterChange {
  readonly field: string;
  readonly label: string;
  readonly old?: unknown;
  readonly new?: unknown;
  readonly clinical?: boolean;
}

export interface ChatterEntry {
  readonly kind: 'change' | 'note';
  readonly id: string;
  readonly created_at: string;
  readonly author: ChatterAuthor | null;
  readonly action?: string;
  readonly changes?: readonly ChatterChange[];
  readonly text?: string;
}

export interface ChatterPage {
  readonly results: readonly ChatterEntry[];
  /** Cursor of the next (older) page, or null on the last one. */
  readonly next_cursor: string | null;
}

/**
 * How a screen feeds the chatter. Both calls must be sent with `silentErrors()`
 * (core/http/http-context.ts): the chatter shows every error itself, inline.
 */
export interface ChatterSource {
  load(cursor: string | null): Observable<ChatterPage>;
  addNote(text: string): Observable<ChatterEntry>;
}

/** Longest note the API accepts (InternalNoteCreateSerializer). */
export const NOTE_MAX_LENGTH = 2000;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A tracked value as the user reads it: « — » when empty, Oui/Non, JJ/MM/AAAA. */
export function formatChangeValue(value: unknown): string {
  if (value === null || value === undefined || value === '') {
    return EMPTY_VALUE;
  }
  if (typeof value === 'boolean') {
    return value ? fr.chatter.yes : fr.chatter.no;
  }
  if (typeof value === 'string') {
    return ISO_DATE.test(value) ? formatDate(value) : value;
  }
  if (typeof value === 'number') {
    return String(value);
  }
  return JSON.stringify(value);
}

/**
 * « Téléphone : 06 12 34 50 00 → 06 12 34 56 78 » for an administrative field,
 * « Allergies : champ modifié » for a clinical one: never its values (D-13).
 */
export function changeLine(change: ChatterChange): string {
  if (change.clinical) {
    return fr.chatter.clinicalChange(change.label);
  }
  return fr.chatter.adminChange(
    change.label,
    formatChangeValue(change.old),
    formatChangeValue(change.new),
  );
}

export type ChatterTone = 'primary' | 'info' | 'warning';

/** Dot colour: notes amber, changes touching a clinical field indigo, others teal. */
export function entryTone(entry: ChatterEntry): ChatterTone {
  if (entry.kind === 'note') {
    return 'warning';
  }
  return entry.changes?.some((change) => change.clinical) ? 'info' : 'primary';
}

/** « 10:42 » for today (Africa/Casablanca), « 12/01/2026 10:42 » before. */
export function entryWhen(createdAt: string, now: Date = new Date()): string {
  return formatDate(createdAt) === formatDate(now)
    ? formatTime(createdAt)
    : formatDateTime(createdAt);
}

export function authorName(entry: ChatterEntry): string {
  return entry.author?.name ?? fr.chatter.system;
}
