import { RoleEnum } from '../api/models';
import { AppId, fr } from '../../i18n/fr';
import { HeldRoles, hasRole } from '../auth/roles';

/**
 * The 10 applications of the launcher (cahier §9.3, D-03: no "Assistant IA" tile).
 * `APP_ROLES` is the frontend's only copy of "who may open which app": the route guards
 * (T-12) and the launcher (T-13) both read it. The backend still enforces every action.
 */
export const APP_IDS = [
  'patients',
  'agenda',
  'waiting-room',
  'consultations',
  'prescriptions',
  'billing',
  'dashboards',
  'audit',
  'users',
  'settings',
] as const satisfies readonly AppId[];

const M: RoleEnum = 'MEDECIN';
const S: RoleEnum = 'SECRETAIRE';
const R: RoleEnum = 'RESPONSABLE';
const A: RoleEnum = 'ADMIN';

/**
 * Roles allowed to open each app, read from the "Oui"/"Lecture" cells of the cahier §3.2
 * matrix (backend `common/permissions_matrix.py`). The action that opens the app is named
 * after each entry.
 */
export const APP_ROLES: Readonly<Record<AppId, readonly RoleEnum[]>> = {
  patients: [M, S], // patients.view (D-10: no patient list for the Responsable)
  agenda: [M, S, R], // agenda.view
  'waiting-room': [M, S], // waiting_room.manage
  consultations: [M], // consultations.create, records.view_clinical
  prescriptions: [M], // clinical_drafts.edit, records.view_clinical
  billing: [M, S, R], // billing.view
  dashboards: [M, S, R, A], // dashboard.own_activity, dashboard.financial, dashboard.system_health
  audit: [R, A], // audit.view
  users: [A], // accounts.manage
  settings: [R], // settings.manage (D-02)
};

/** Tile colour pairs of docs/ui-identity.md §2 (tokens `--mc-tile-<tone>-tint|ink`). */
export type AppTone = 'teal' | 'coral' | 'indigo' | 'amber' | 'green' | 'slate';

/** Tile colour of each app, as in the approved launcher mockups (D-42). */
export const APP_TONES: Readonly<Record<AppId, AppTone>> = {
  patients: 'teal',
  agenda: 'indigo',
  'waiting-room': 'amber',
  consultations: 'coral',
  prescriptions: 'green',
  billing: 'teal',
  dashboards: 'indigo',
  audit: 'slate',
  users: 'coral',
  settings: 'slate',
};

/** One menu pill of an app's navbar (cahier §9.3 "menus de l’application"). */
export interface AppMenu {
  readonly label: string;
  readonly path: string;
  /** Highlighted on this exact path only (a list menu whose sub-pages have their own menu). */
  readonly exact?: boolean;
}

/**
 * Navbar menus of each app. Empty until the app's own task builds its screens.
 */
export const APP_MENUS: Readonly<Record<AppId, readonly AppMenu[]>> = {
  patients: [
    { label: fr.pages.patients.menus.list, path: '/apps/patients', exact: true },
    { label: fr.pages.patients.menus.duplicates, path: '/apps/patients/doublons' },
    { label: fr.pages.patients.menus.archived, path: '/apps/patients/archives' },
  ],
  agenda: [],
  'waiting-room': [
    { label: fr.pages.waitingRoom.menus.today, path: '/apps/waiting-room', exact: true },
    { label: fr.pages.waitingRoom.menus.dayClosing, path: '/apps/waiting-room/cloture' },
  ],
  consultations: [],
  prescriptions: [],
  billing: [
    { label: fr.pages.billing.menus.invoices, path: '/apps/billing', exact: true },
    { label: fr.pages.billing.menus.cashClosing, path: '/apps/billing/cloture' },
  ],
  dashboards: [],
  audit: [],
  users: [],
  settings: [
    { label: fr.pages.settings.menus.clinic, path: '/apps/settings', exact: true },
    { label: fr.pages.settings.menus.hours, path: '/apps/settings/horaires' },
    { label: fr.pages.settings.menus.closures, path: '/apps/settings/fermetures' },
    { label: fr.pages.settings.menus.types, path: '/apps/settings/types-rendez-vous' },
    { label: fr.pages.settings.menus.acts, path: '/apps/settings/actes' },
    { label: fr.pages.settings.menus.rules, path: '/apps/settings/remboursements' },
    { label: fr.pages.settings.menus.doctors, path: '/apps/settings/medecins' },
  ],
};

export interface AppEntry {
  readonly id: AppId;
  readonly label: string;
  readonly path: string;
  readonly roles: readonly RoleEnum[];
  readonly tone: AppTone;
  /** Two-tone line pictogram (D-42), drawn in `currentColor`. */
  readonly icon: string;
  readonly menus: readonly AppMenu[];
}

export const APPS: readonly AppEntry[] = APP_IDS.map((id) => ({
  id,
  label: fr.apps[id],
  path: `/apps/${id}`,
  roles: APP_ROLES[id],
  tone: APP_TONES[id],
  icon: `/assets/app-icons/${id}.svg`,
  menus: APP_MENUS[id],
}));

/** The apps an account may open, in launcher order: the union of its roles' apps (D-69). */
export function appsFor(roles: HeldRoles): AppEntry[] {
  return APPS.filter((app) => canOpenApp(roles, app.id));
}

export function appById(id: string | null | undefined): AppEntry | undefined {
  return APPS.find((app) => app.id === id);
}

export function canOpenApp(roles: HeldRoles, id: AppId): boolean {
  return hasRole(roles, ...APP_ROLES[id]);
}

export function appLabel(id: AppId): string {
  return fr.apps[id];
}
