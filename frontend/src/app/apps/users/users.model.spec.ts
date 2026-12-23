import { RoleEnum } from '../../core/api/models/role-enum';
import { ROLE_ENUM } from '../../core/api/models/role-enum-array';
import { fr } from '../../i18n/fr';
import { withExclusiveFilters } from '../../ui/control-panel/control-panel.state';
import { aUser } from './testing/users-fixtures';
import {
  USER_FILTERS,
  actionFor,
  allowedStatuses,
  blockedRole,
  sameRoles,
  usersListParams,
} from './users.model';

const text = fr.pages.users;

describe('users model', () => {
  it('test_d69_only_the_allowed_role_sets_can_be_ticked', () => {
    const { adminAlone, careAndDesk } = text.roleBlocked;
    const blocked = (chosen: RoleEnum[]) => ROLE_ENUM.map((role) => blockedRole(role, chosen));

    // In the order MEDECIN, SECRETAIRE, RESPONSABLE, ADMIN.
    expect(blocked([])).toEqual([null, null, null, null]);
    expect(blocked(['MEDECIN'])).toEqual([null, careAndDesk, null, adminAlone]);
    expect(blocked(['SECRETAIRE'])).toEqual([careAndDesk, null, null, adminAlone]);
    expect(blocked(['RESPONSABLE'])).toEqual([null, null, null, adminAlone]);
    expect(blocked(['ADMIN'])).toEqual([adminAlone, adminAlone, adminAlone, null]);
    expect(blockedRole('SECRETAIRE', ['MEDECIN', 'RESPONSABLE'])).toBe(careAndDesk);
  });

  it('test_d69_same_roles_whatever_their_order', () => {
    expect(sameRoles(['MEDECIN', 'RESPONSABLE'], ['RESPONSABLE', 'MEDECIN'])).toBe(true);
    expect(sameRoles(['MEDECIN'], ['MEDECIN', 'RESPONSABLE'])).toBe(false);
    expect(sameRoles(['MEDECIN'], ['SECRETAIRE'])).toBe(false);
  });

  it('test_ef11_maps_facets_to_api_params', () => {
    expect(usersListParams({ search: [], filters: [], page: 1 })).toEqual({ page: 1 });
    expect(
      usersListParams({
        search: ['tazi'],
        filters: ['role:MEDECIN', 'status:locked'],
        page: 2,
      }),
    ).toEqual({ page: 2, search: 'tazi', role: 'MEDECIN', status: 'locked' });
    // Hand-edited URL: unknown values are ignored, the last value of a facet wins.
    expect(
      usersListParams({
        search: ['a', 'b'],
        filters: ['role:ROOT', 'role:ADMIN', 'role:SECRETAIRE', 'status:deleted'],
        page: 1,
      }),
    ).toEqual({ page: 1, search: 'b', role: 'SECRETAIRE' });
  });

  it('test_ef11_role_and_status_groups_are_single_choice', () => {
    const roles = USER_FILTERS.filter((option) => option.group === text.roleGroup);
    const statuses = USER_FILTERS.filter((option) => option.group === text.statusGroup);

    expect(roles.map((option) => option.label)).toEqual([
      'Médecin',
      'Secrétaire',
      'Responsable du cabinet',
      'Administrateur technique',
    ]);
    expect(statuses.map((option) => option.label)).toEqual(['Actif', 'Verrouillé', 'Désactivé']);
    expect(USER_FILTERS.every((option) => option.exclusive)).toBe(true);
    expect(
      withExclusiveFilters(['role:MEDECIN', 'status:active', 'role:ADMIN'], USER_FILTERS),
    ).toEqual(['status:active', 'role:ADMIN']);
  });

  it('test_ef09_status_changes_map_to_account_actions', () => {
    expect(actionFor('active', 'inactive')).toBe('deactivate');
    expect(actionFor('locked', 'inactive')).toBe('deactivate');
    expect(actionFor('inactive', 'active')).toBe('reactivate');
    expect(actionFor('locked', 'active')).toBe('unlock');
    expect(actionFor('active', 'locked')).toBeNull();
    expect(actionFor('inactive', 'locked')).toBeNull();
    expect(actionFor('active', 'active')).toBeNull();
  });

  it('test_rg04_own_account_cannot_be_deactivated', () => {
    expect(allowedStatuses(aUser(), false)).toEqual(['inactive']);
    expect(allowedStatuses(aUser(), true)).toEqual([]);
    expect(allowedStatuses(aUser({ status: 'locked' }), false)).toEqual(['active', 'inactive']);
    expect(allowedStatuses(aUser({ status: 'inactive' }), false)).toEqual(['active']);
  });
});
