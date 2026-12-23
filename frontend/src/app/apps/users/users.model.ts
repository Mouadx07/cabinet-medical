import { UsersList$Params } from '../../core/api/fn/users/users-list';
import { ROLE_ENUM } from '../../core/api/models/role-enum-array';
import { RoleEnum } from '../../core/api/models/role-enum';
import { User } from '../../core/api/models/user';
import { USER_STATUS_ENUM } from '../../core/api/models/user-status-enum-array';
import { UserStatusEnum } from '../../core/api/models/user-status-enum';
import { rolesLabel } from '../../core/auth/roles';
import { fr } from '../../i18n/fr';
import { ControlPanelState, FilterOption } from '../../ui/control-panel/control-panel.state';
import { StatusOption as ControlStatusOption } from '../../ui/form-view/status-control';
import { CheckboxOption } from '../../ui/forms/checkbox-group';
import { ListColumn, StatusOption } from '../../ui/list-view/list-view.model';

const text = fr.pages.users;

export const USERS_URL = '/apps/users';
export const NEW_USER_URL = '/apps/users/new';

export function userUrl(user: Pick<User, 'id'>): string {
  return `${USERS_URL}/${user.id}`;
}

export function roleLabel(role: RoleEnum): string {
  return fr.shell.roles[role];
}

/** The role sets an account may hold (D-69; backend `accounts.models.ALLOWED_ROLE_SETS`). */
export const ALLOWED_ROLE_SETS: readonly (readonly RoleEnum[])[] = [
  ['MEDECIN'],
  ['SECRETAIRE'],
  ['RESPONSABLE'],
  ['ADMIN'],
  ['MEDECIN', 'RESPONSABLE'],
  ['SECRETAIRE', 'RESPONSABLE'],
];

/** Why `role` cannot join the roles already chosen; null when it can (D-69). */
export function blockedRole(role: RoleEnum, chosen: readonly RoleEnum[]): string | null {
  const wanted = [...chosen, role];
  if (ALLOWED_ROLE_SETS.some((set) => wanted.every((one) => set.includes(one)))) return null;
  return wanted.includes('ADMIN') ? text.roleBlocked.adminAlone : text.roleBlocked.careAndDesk;
}

export const ROLE_OPTIONS: readonly CheckboxOption<RoleEnum>[] = ROLE_ENUM.map((role) => ({
  value: role,
  label: roleLabel(role),
}));

export function sameRoles(a: readonly RoleEnum[], b: readonly RoleEnum[]): boolean {
  return a.length === b.length && a.every((role) => b.includes(role));
}

/** Status of an account (EF-11) with its colour: the label carries the meaning (WCAG 1.4.1). */
export const USER_STATUSES: Readonly<Record<UserStatusEnum, StatusOption>> = {
  active: { label: text.statuses.active, tone: 'success' },
  locked: { label: text.statuses.locked, tone: 'warning' },
  inactive: { label: text.statuses.inactive, tone: 'neutral' },
};

export const STATUS_OPTIONS: readonly ControlStatusOption[] = USER_STATUS_ENUM.map((status) => ({
  value: status,
  label: USER_STATUSES[status].label,
}));

/** Endpoint behind each status change of an account (EF-09, RG-01, D-40). */
export type AccountAction = 'deactivate' | 'reactivate' | 'unlock';

/** The action that moves an account from `from` to `to`, if any. */
export function actionFor(from: UserStatusEnum, to: UserStatusEnum): AccountAction | null {
  if (to === 'inactive' && from !== 'inactive') return 'deactivate';
  if (to === 'active' && from === 'inactive') return 'reactivate';
  if (to === 'active' && from === 'locked') return 'unlock';
  return null;
}

/**
 * Status changes offered on an account. Never the deactivation of one's own account
 * (RG-04, D-14); the server still refuses it, and the last active administrator.
 */
export function allowedStatuses(user: User, self: boolean): UserStatusEnum[] {
  return USER_STATUS_ENUM.filter(
    (status) => actionFor(user.status, status) !== null && !(self && status === 'inactive'),
  );
}

const ROLE_FILTER_PREFIX = 'role:';
const STATUS_FILTER_PREFIX = 'status:';

/**
 * Control-panel filters (EF-11): role and status. The API takes one value of each, so each
 * group is single-choice (`exclusive`).
 */
export const USER_FILTERS: readonly FilterOption[] = [
  ...ROLE_ENUM.map((role) => ({
    id: ROLE_FILTER_PREFIX + role,
    label: roleLabel(role),
    group: text.roleGroup,
    exclusive: true,
  })),
  ...USER_STATUS_ENUM.map((status) => ({
    id: STATUS_FILTER_PREFIX + status,
    label: USER_STATUSES[status].label,
    group: text.statusGroup,
    exclusive: true,
  })),
];

function lastValue<T extends string>(
  filters: readonly string[],
  prefix: string,
  allowed: readonly T[],
): T | undefined {
  const values = filters
    .filter((id) => id.startsWith(prefix))
    .map((id) => id.slice(prefix.length) as T)
    .filter((value) => allowed.includes(value));
  return values.at(-1);
}

/** API query of the account list for a control-panel state (EF-11, 25 per page, D-05). */
export function usersListParams(
  state: Pick<ControlPanelState, 'search' | 'filters' | 'page'>,
): UsersList$Params {
  const params: UsersList$Params = { page: state.page };
  const search = state.search.at(-1);
  const role = lastValue(state.filters, ROLE_FILTER_PREFIX, ROLE_ENUM);
  const status = lastValue(state.filters, STATUS_FILTER_PREFIX, USER_STATUS_ENUM);
  if (search) params.search = search;
  if (role) params.role = role;
  if (status) params.status = status;
  return params;
}

/** Columns of the account list; the API orders by last name, first name, e-mail. */
export const USER_COLUMNS: readonly ListColumn<User>[] = [
  { key: 'full_name', label: text.columns.name, avatar: true },
  { key: 'email', label: text.columns.email },
  { key: 'phone', label: text.columns.phone, muted: true },
  { key: 'role', label: text.columns.role, value: (user) => rolesLabel(user.roles) },
  { key: 'status', label: text.columns.status, type: 'status', statuses: USER_STATUSES },
];
