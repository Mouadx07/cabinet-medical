import { RoleEnum } from '../api/models';
import { APPS, APP_ROLES, canOpenApp } from './app-registry';

/**
 * Pins "who opens which app" to the cahier §3.2 matrix (backend
 * `common/permissions_matrix.py`) so a change on either side is a deliberate one.
 */
const EXPECTED: Record<RoleEnum, string[]> = {
  MEDECIN: [
    'patients',
    'agenda',
    'waiting-room',
    'consultations',
    'prescriptions',
    'billing',
    'dashboards',
  ],
  SECRETAIRE: ['patients', 'agenda', 'waiting-room', 'billing', 'dashboards'],
  RESPONSABLE: ['agenda', 'billing', 'dashboards', 'audit', 'settings'],
  ADMIN: ['dashboards', 'audit', 'users'],
};

describe('app registry', () => {
  it.each(Object.entries(EXPECTED))('test_enf01_%s_opens_exactly_its_apps', (role, apps) => {
    const allowed = APPS.filter((app) => canOpenApp(role as RoleEnum, app.id)).map((app) => app.id);

    expect(allowed).toEqual(apps);
  });

  it('test_d02_settings_is_for_the_responsable_only', () => {
    expect(APP_ROLES.settings).toEqual(['RESPONSABLE']);
  });

  it('test_enf01_no_role_opens_nothing', () => {
    expect(APPS.some((app) => canOpenApp(null, app.id))).toBe(false);
  });
});
