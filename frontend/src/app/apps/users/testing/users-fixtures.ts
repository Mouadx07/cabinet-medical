import { User } from '../../../core/api/models/user';

/** A fictitious account of the tests (API shape of `GET /api/users/<id>`). */
export function aUser(overrides: Partial<User> = {}): User {
  return {
    id: 'u-1',
    email: 'k.tazi@medicab.test',
    first_name: 'Karim',
    last_name: 'Tazi',
    full_name: 'Karim Tazi',
    phone: '0612345678',
    roles: ['MEDECIN'],
    status: 'active',
    is_active: true,
    locked_until: null,
    must_change_password: false,
    created_at: '2026-11-30T09:00:00Z',
    updated_at: '2026-11-30T09:00:00Z',
    version: 3,
    ...overrides,
  };
}
