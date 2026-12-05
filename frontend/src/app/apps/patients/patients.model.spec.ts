import { FormControl } from '@angular/forms';

import { fr } from '../../i18n/fr';
import { aPatient } from './testing/patients-fixtures';
import {
  PATIENT_COLUMNS,
  PATIENT_FILTERS,
  actionFor,
  allowedStatuses,
  birthDateValidator,
  cinValidator,
  patientCounters,
  patientsListParams,
  phoneValidator,
  todayIso,
} from './patients.model';

const text = fr.pages.patients;
const state = { search: [] as string[], filters: [] as string[], page: 1 };

function errorsOf(validator: (c: FormControl) => unknown, value: string): unknown {
  return validator(new FormControl(value));
}

describe('patients.model', () => {
  it('test_ef15_list_params_default_page_without_status', () => {
    expect(patientsListParams(state, null, false)).toEqual({ page: 1 });
  });

  it('test_ef14_list_params_last_search_term_and_coverage', () => {
    const params = patientsListParams(
      { search: ['amrani', 'benali'], filters: ['coverage:CNSS', 'coverage:CNOPS'], page: 3 },
      null,
      false,
    );
    expect(params).toEqual({ page: 3, search: 'benali', coverage_organism: 'CNOPS' });
  });

  it('test_ef15_list_params_sort_maps_to_api_ordering', () => {
    expect(patientsListParams(state, { field: 'name', direction: 'desc' }, false).ordering).toEqual(
      ['-last_name'],
    );
    expect(
      patientsListParams(state, { field: 'file_number', direction: 'asc' }, false).ordering,
    ).toEqual(['file_number']);
    // Not a sortable column: ignored.
    expect(patientsListParams(state, { field: 'phone', direction: 'asc' }, false).ordering).toBe(
      undefined,
    );
  });

  it('test_ef15_status_filter_sent_to_the_api', () => {
    expect(patientsListParams({ ...state, filters: ['status:merged'] }, null, false).status).toBe(
      'merged',
    );
    expect(
      patientsListParams({ ...state, filters: ['status:active', 'status:archived'] }, null, false)
        .status,
    ).toBe('archived');
    expect(PATIENT_FILTERS.map((filter) => filter.label)).toEqual(
      expect.arrayContaining(['Actif', 'Archivé', 'Fusionné', 'CNSS']),
    );
  });

  it('test_ef15_age_sort_is_the_inverse_birth_date_order', () => {
    expect(patientsListParams(state, { field: 'age', direction: 'asc' }, false).ordering).toEqual([
      '-birth_date',
    ]);
    expect(patientsListParams(state, { field: 'age', direction: 'desc' }, false).ordering).toEqual([
      'birth_date',
    ]);
  });

  it('test_ef17_archives_screen_asks_for_archived_files', () => {
    expect(patientsListParams(state, null, true).status).toBe('archived');
  });

  it('test_ef15_unknown_coverage_filter_is_ignored', () => {
    expect(
      patientsListParams({ ...state, filters: ['coverage:MUTUELLE'] }, null, false)
        .coverage_organism,
    ).toBeUndefined();
    expect(PATIENT_FILTERS.every((filter) => filter.exclusive)).toBe(true);
  });

  it('test_d46_balance_due_counter_and_list_column', () => {
    const counters = patientCounters({ id: 'p-1', balance_due: '450.00' }, { invoices: 2 });
    expect(counters.at(-1)).toEqual({
      key: 'balance',
      label: text.counters.balance,
      count: 0,
      amount: '450.00',
      link: '/apps/billing',
      queryParams: { patient: 'p-1' },
    });
    // A role that does not see invoices gets no balance_due: no counter.
    expect(patientCounters({ id: 'p-1' }, { invoices: 2 }).map((c) => c.key)).toEqual(['invoices']);
    const column = PATIENT_COLUMNS.find((candidate) => candidate.key === 'balance_due');
    expect(column?.label).toBe(text.columns.balance);
    expect(column?.type).toBe('money');
    expect(column?.value?.(aPatient({ balance_due: '120.50' }))).toBe('120.50');
  });

  it('test_rg30_counters_only_for_keys_sent_by_the_api', () => {
    const secretary = patientCounters({ id: 'p-1' }, { appointments: 2, invoices: 1 });
    expect(secretary.map((counter) => counter.key)).toEqual(['appointments', 'invoices']);
    expect(secretary[0]).toEqual({
      key: 'appointments',
      label: text.counters.appointments,
      count: 2,
      link: '/apps/agenda',
      queryParams: { patient: 'p-1' },
    });
    const doctor = patientCounters(
      { id: 'p-1' },
      { appointments: 0, consultations: 5, documents: 4, invoices: 2 },
    );
    expect(doctor.map((counter) => counter.label)).toEqual([
      'Rendez-vous',
      'Consultations',
      'Documents',
      'Factures',
    ]);
  });

  it('test_ef17_status_transitions_archive_and_restore_only', () => {
    expect(actionFor('active', 'archived')).toBe('archive');
    expect(actionFor('archived', 'active')).toBe('restore');
    expect(actionFor('merged', 'active')).toBeNull();
    expect(allowedStatuses({ status: 'active' })).toEqual(['archived']);
    expect(allowedStatuses({ status: 'archived' })).toEqual(['active']);
    expect(allowedStatuses({ status: 'merged' })).toEqual([]);
  });

  it('test_rg06_cin_format', () => {
    expect(errorsOf(cinValidator, '')).toBeNull();
    expect(errorsOf(cinValidator, 'BE123456')).toBeNull();
    expect(errorsOf(cinValidator, 'be 123')).toBeNull(); // normalized like the API
    expect(errorsOf(cinValidator, 'A1')).toBeNull();
    expect(errorsOf(cinValidator, 'ABC123')).toEqual({ cin: text.errors.cin });
    expect(errorsOf(cinValidator, 'AB1234567')).toEqual({ cin: text.errors.cin });
    expect(errorsOf(cinValidator, '123456')).toEqual({ cin: text.errors.cin });
  });

  it('test_rg06_phone_format', () => {
    expect(errorsOf(phoneValidator, '')).toBeNull();
    expect(errorsOf(phoneValidator, '0612345678')).toBeNull();
    expect(errorsOf(phoneValidator, '06 12-34.56 78')).toBeNull();
    expect(errorsOf(phoneValidator, '+212712345678')).toBeNull();
    expect(errorsOf(phoneValidator, '0812345678')).toEqual({ phone: text.errors.phone });
    expect(errorsOf(phoneValidator, '061234567')).toEqual({ phone: text.errors.phone });
    expect(errorsOf(phoneValidator, '+33612345678')).toEqual({ phone: text.errors.phone });
  });

  it('test_rg06_birth_date_not_future_nor_over_120_years', () => {
    const validator = birthDateValidator(() => '2026-12-01');
    expect(errorsOf(validator, '2026-12-01')).toBeNull();
    expect(errorsOf(validator, '1906-12-01')).toBeNull();
    expect(errorsOf(validator, '2026-12-02')).toEqual({ birthFuture: text.errors.birthFuture });
    expect(errorsOf(validator, '1906-11-30')).toEqual({ birthTooOld: text.errors.birthTooOld });
  });

  it('test_rg06_today_is_an_iso_date_of_the_clinic', () => {
    expect(todayIso(new Date('2026-12-01T12:00:00Z'))).toBe('2026-12-01');
    expect(todayIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
