import { AppId, fr } from '../../i18n/fr';

/**
 * The 10 applications of the launcher (cahier §9.3, D-03: no "Assistant IA" tile).
 * Role filtering comes from the permission matrix (T-10) and the launcher (T-13).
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

export interface AppEntry {
  readonly id: AppId;
  readonly label: string;
  readonly path: string;
}

export const APPS: readonly AppEntry[] = APP_IDS.map((id) => ({
  id,
  label: fr.apps[id],
  path: `/apps/${id}`,
}));

export function appLabel(id: AppId): string {
  return fr.apps[id];
}
