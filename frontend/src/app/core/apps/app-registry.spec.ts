import { RoleEnum } from '../api/models';
import { APPS, APP_ROLES, appsFor, canOpenApp } from './app-registry';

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
    const allowed = APPS.filter((app) => canOpenApp([role as RoleEnum], app.id)).map(
      (app) => app.id,
    );

    expect(allowed).toEqual(apps);
  });

  it('test_d02_settings_is_for_the_responsable_only', () => {
    expect(APP_ROLES.settings).toEqual(['RESPONSABLE']);
  });

  it.each([
    ['MEDECIN', 'RESPONSABLE'],
    ['SECRETAIRE', 'RESPONSABLE'],
  ] as const)('test_d69_%s_and_%s_open_the_union_of_their_apps', (first, second) => {
    const union = new Set([...EXPECTED[first], ...EXPECTED[second]]);
    const inOrder = APPS.map((app) => app.id).filter((id) => union.has(id));

    expect(appsFor([first, second]).map((app) => app.id)).toEqual(inOrder);
  });

  it('test_enf01_no_role_opens_nothing', () => {
    expect(APPS.some((app) => canOpenApp([], app.id))).toBe(false);
    expect(APPS.some((app) => canOpenApp(null, app.id))).toBe(false);
  });

  it('test_d03_launcher_has_exactly_10_apps', () => {
    expect(APPS).toHaveLength(10);
  });

  it('test_d42_every_app_has_a_tile_tone_and_its_own_icon', () => {
    const tones = ['teal', 'coral', 'indigo', 'amber', 'green', 'slate'];

    for (const app of APPS) {
      expect(tones).toContain(app.tone);
      expect(app.icon).toBe(`/assets/app-icons/${app.id}.svg`);
    }
    expect(new Set(APPS.map((app) => app.icon)).size).toBe(APPS.length);
  });

  it('test_enf01_apps_for_matches_can_open_app', () => {
    expect(appsFor(['ADMIN']).map((app) => app.id)).toEqual(EXPECTED.ADMIN);
    expect(appsFor(null)).toEqual([]);
  });
});
