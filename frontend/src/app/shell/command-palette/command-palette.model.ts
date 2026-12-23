import { Params } from '@angular/router';

import { AppId, fr } from '../../i18n/fr';
import { SearchPatientRef, SearchResults } from '../../core/api/models';
import { HeldRoles } from '../../core/auth/roles';
import { appsFor, canOpenApp } from '../../core/apps/app-registry';
import { formatDate, formatMoney, formatTime } from '../../ui/format/format';
import { normalize } from '../launcher/launcher.page';

const text = fr.palette;

/** The sections of the palette, in display order (EF-69). */
export type PaletteSection = 'screens' | 'patients' | 'appointments' | 'invoices';
export const PALETTE_SECTIONS: readonly PaletteSection[] = [
  'screens',
  'patients',
  'appointments',
  'invoices',
];

/** The data sections come from `GET /api/search` (2 to 100 characters). */
export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_LENGTH = 100;
/** Pause in typing before the data search is sent. */
export const SEARCH_DEBOUNCE_MS = 250;
const MAX_SCREENS = 8;

/**
 * The app that shows each data section: the palette asks the server only for roles that may
 * open one of them (the server gates each section again with the same §3.2 action).
 */
const DATA_APPS: Readonly<Record<Exclude<PaletteSection, 'screens'>, AppId>> = {
  patients: 'patients', // patients.view
  appointments: 'agenda', // agenda.view
  invoices: 'billing', // billing.view
};

export interface PaletteItem {
  /** Unique within the palette (DOM id of the option). */
  readonly key: string;
  readonly section: PaletteSection;
  readonly label: string;
  readonly detail: string;
  readonly path: string;
  readonly queryParams?: Params;
}

export interface PaletteGroup {
  readonly section: PaletteSection;
  readonly label: string;
  readonly items: readonly PaletteItem[];
}

/** May this account search patients, appointments or invoices at all? (No: the administrator.) */
export function canSearchData(roles: HeldRoles): boolean {
  return Object.values(DATA_APPS).some((app) => canOpenApp(roles, app));
}

/** The app screens and menus the account may open whose name matches `query` (all if empty). */
export function screenItems(roles: HeldRoles, query: string): PaletteItem[] {
  const wanted = normalize(query);
  const items: PaletteItem[] = [];
  for (const app of appsFor(roles)) {
    items.push({
      key: `screen-${app.id}`,
      section: 'screens',
      label: app.label,
      detail: '',
      path: app.path,
    });
    for (const menu of app.menus) {
      if (menu.path === app.path) continue;
      items.push({
        key: `screen-${app.id}-${menu.path.split('/').pop() ?? ''}`,
        section: 'screens',
        label: text.screenIn(app.label, menu.label),
        detail: '',
        path: menu.path,
      });
    }
  }
  const found = wanted ? items.filter((item) => normalize(item.label).includes(wanted)) : items;
  return found.slice(0, MAX_SCREENS);
}

function fullName(patient: SearchPatientRef): string {
  return `${patient.last_name.toUpperCase()} ${patient.first_name}`;
}

/** « 2026-12-12 » for the agenda URL: the appointment's day in Africa/Casablanca. */
function agendaDay(start: string): string {
  const [day, month, year] = formatDate(start).split('/');
  return `${year}-${month}-${day}`;
}

/** The palette options of a `GET /api/search` answer, in display order. */
export function dataItems(results: SearchResults): PaletteItem[] {
  const patients = (results.patients ?? []).map<PaletteItem>((patient) => ({
    key: `patient-${patient.id}`,
    section: 'patients',
    label: fullName(patient),
    detail: `${patient.file_number} · ${text.born(formatDate(patient.birth_date))}`,
    path: `/apps/patients/${patient.id}`,
  }));
  const appointments = (results.appointments ?? []).map<PaletteItem>((appointment) => ({
    key: `appointment-${appointment.id}`,
    section: 'appointments',
    label: `${fullName(appointment.patient)} — ${formatDate(appointment.start)} ${formatTime(appointment.start)}`,
    detail: `${appointment.doctor_name} · ${appointment.status_label}`,
    path: '/apps/agenda',
    queryParams: { mode: 'day', date: agendaDay(appointment.start), doctor: appointment.doctor },
  }));
  const invoices = (results.invoices ?? []).map<PaletteItem>((invoice) => ({
    key: `invoice-${invoice.id}`,
    section: 'invoices',
    label: invoice.number ?? text.draft,
    detail: `${fullName(invoice.patient)} · ${formatMoney(invoice.total)} · ${invoice.status_label}`,
    path: `/apps/billing/${invoice.id}`,
  }));
  return [...patients, ...appointments, ...invoices];
}

/** Items grouped by section, empty sections left out. */
export function groupItems(items: readonly PaletteItem[]): PaletteGroup[] {
  return PALETTE_SECTIONS.map((section) => ({
    section,
    label: text.sections[section],
    items: items.filter((item) => item.section === section),
  })).filter((group) => group.items.length > 0);
}
