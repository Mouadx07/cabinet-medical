import { RoleEnum } from '../api/models';
import { AppId, fr } from '../../i18n/fr';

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

export interface AppEntry {
  readonly id: AppId;
  readonly label: string;
  readonly path: string;
  readonly roles: readonly RoleEnum[];
}

export const APPS: readonly AppEntry[] = APP_IDS.map((id) => ({
  id,
  label: fr.apps[id],
  path: `/apps/${id}`,
  roles: APP_ROLES[id],
}));

export function canOpenApp(role: RoleEnum | null | undefined, id: AppId): boolean {
  return role != null && APP_ROLES[id].includes(role);
}

export function appLabel(id: AppId): string {
  return fr.apps[id];
}
