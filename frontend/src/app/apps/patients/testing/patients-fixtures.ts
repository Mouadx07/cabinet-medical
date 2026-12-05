import { Patient } from '../../../core/api/models/patient';

/** A fictitious patient file of the tests (API shape of `GET /api/patients/<id>`). */
export function aPatient(overrides: Partial<Patient> = {}): Patient {
  return {
    id: 'p-1',
    file_number: 'P-2026-00012',
    last_name: 'Amrani',
    first_name: 'Youssef',
    sex: 'M',
    birth_date: '1984-03-14',
    age: 42,
    cin: 'BE123456',
    phone: '0612345678',
    email: 'y.amrani@example.ma',
    address: '12 rue Ibn Sina',
    city: 'Casablanca',
    emergency_contact_name: 'Fatima Amrani',
    emergency_contact_phone: '0698765432',
    coverage_organism: 'CNSS',
    registration_number: '123456789',
    is_ald: false,
    reminder_consent: true,
    status: 'active',
    merged_into: null,
    next_appointment_at: null,
    balance_due: '0.00',
    created_at: '2026-11-30T09:00:00Z',
    updated_at: '2026-11-30T09:00:00Z',
    version: 3,
    ...overrides,
  };
}
