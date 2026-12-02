import { AgendaAppointmentType } from '../../../core/api/models/agenda-appointment-type';
import { AgendaDoctor } from '../../../core/api/models/agenda-doctor';
import { Appointment } from '../../../core/api/models/appointment';
import { AppointmentDetail } from '../../../core/api/models/appointment-detail';

/**
 * Fictitious agenda data of the tests (API shapes of T-26). Times are in July 2025, when
 * Casablanca is UTC+1 in every tz database: 08:00Z shows as 09:00.
 */
export const DOCTOR_ID = '11111111-1111-4111-8111-111111111111';
export const OTHER_DOCTOR_ID = '22222222-2222-4222-8222-222222222222';
export const TYPE_ID = '33333333-3333-4333-8333-333333333333';
export const SHORT_TYPE_ID = '44444444-4444-4444-8444-444444444444';

export const DOCTORS: AgendaDoctor[] = [
  { id: DOCTOR_ID, full_name: 'Karim Benali' },
  { id: OTHER_DOCTOR_ID, full_name: 'Nadia Tazi' },
];

export const TYPES: AgendaAppointmentType[] = [
  { id: TYPE_ID, label: 'Consultation', default_duration: 20, color: 'teal' },
  { id: SHORT_TYPE_ID, label: 'Renouvellement', default_duration: 10, color: 'indigo' },
];

export function anAppointment(overrides: Partial<Appointment> = {}): Appointment {
  return {
    id: 'a-1',
    patient: { id: 'p-1', file_number: 'P-2026-00012', first_name: 'Youssef', last_name: 'Amrani' },
    doctor: DOCTOR_ID,
    doctor_name: 'Karim Benali',
    type: TYPE_ID,
    type_label: 'Consultation',
    type_color: 'teal',
    start: '2025-07-14T08:00:00Z',
    end: '2025-07-14T08:20:00Z',
    duration: 20,
    reason: 'Contrôle',
    status: 'scheduled',
    cancel_reason: '',
    arrived_at: null,
    called_at: null,
    created_at: '2025-07-01T09:00:00Z',
    updated_at: '2025-07-01T09:00:00Z',
    version: 1,
    ...overrides,
  };
}

export function aDetail(overrides: Partial<AppointmentDetail> = {}): AppointmentDetail {
  return {
    ...anAppointment(),
    history: [
      {
        from_status: 'scheduled',
        to_status: 'confirmed',
        changed_at: '2025-07-02T09:42:00Z',
        changed_by: 'u-1',
        changed_by_name: 'Salma Idrissi',
      },
    ],
    ...overrides,
  };
}

/** A conflict refusal of the API (EF-27): 409 with the 3 next free slots. */
export const CONFLICT_BODY = {
  code: 'slot_unavailable',
  message: 'Ce créneau est déjà pris pour ce médecin.',
  fields: {},
  suggestions: [
    { start: '2025-07-14T08:20:00Z', end: '2025-07-14T08:40:00Z' },
    { start: '2025-07-14T08:40:00Z', end: '2025-07-14T09:00:00Z' },
    { start: '2025-07-14T09:00:00Z', end: '2025-07-14T09:20:00Z' },
  ],
};
