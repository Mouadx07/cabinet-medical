import { RoleEnum } from '../api/models/role-enum';
import { fr } from '../../i18n/fr';

/** The roles of the signed-in user; an account may hold several (D-69). */
export type HeldRoles = readonly RoleEnum[] | null | undefined;

/** Does the account hold at least one of these roles? (A right given to any of them is given.) */
export function hasRole(held: HeldRoles, ...wanted: readonly RoleEnum[]): boolean {
  return (held ?? []).some((role) => wanted.includes(role));
}

/** « Médecin + Responsable du cabinet ». */
export function rolesLabel(roles: HeldRoles): string {
  return (roles ?? []).map((role) => fr.shell.roles[role]).join(' + ');
}
