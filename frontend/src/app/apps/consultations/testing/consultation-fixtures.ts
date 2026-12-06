import { Consultation } from '../../../core/api/models/consultation';

export const CONSULTATION_ID = '55555555-5555-4555-8555-555555555555';
export const PATIENT_ID = '66666666-6666-4666-8666-666666666666';
/** Id of the signed-in doctor in the tests (`sessionFor('MEDECIN')`). */
export const AUTHOR_ID = 'user-medecin';

/** A draft consultation of the signed-in doctor (fictitious data). */
export function aConsultation(overrides: Partial<Consultation> = {}): Consultation {
  return {
    id: CONSULTATION_ID,
    patient: PATIENT_ID,
    patient_detail: {
      id: PATIENT_ID,
      file_number: 'P-2026-00012',
      first_name: 'Youssef',
      last_name: 'Amrani',
    },
    doctor: AUTHOR_ID,
    doctor_name: 'Dr Salma Bennani',
    appointment: null,
    date: '2026-12-01T09:40:00Z',
    status: 'draft',
    finalized_at: null,
    abnormal: [],
    amendments: [],
    ai_sections: [],
    bmi: null,
    systolic: null,
    diastolic: null,
    heart_rate: null,
    temperature: null,
    weight: null,
    height: null,
    spo2: null,
    glycemia: null,
    visit_reason: '',
    anamnesis: '',
    examination: '',
    diagnosis: '',
    icd10_code: '',
    plan: '',
    created_at: '2026-12-01T09:40:00Z',
    updated_at: '2026-12-01T09:40:00Z',
    version: 1,
    ...overrides,
  };
}
