import { convertToParamMap } from '@angular/router';

import { ApiError } from '../../core/http/api-error';
import {
  STATUSES,
  STATUS_TONES,
  agendaQueryParams,
  agendaRights,
  canCancel,
  canConfirm,
  canManageAppointment,
  conflictSuggestions,
  isLocked,
  isSlotConflict,
  mergeAvailability,
  movedMessage,
  parseAgendaState,
  statusLabel,
  suggestionLabel,
  toCalendarItem,
  visibleAppointments,
} from './agenda.model';
import {
  CONFLICT_BODY,
  DOCTOR_ID,
  OTHER_DOCTOR_ID,
  anAppointment,
} from './testing/agenda-fixtures';

describe('agenda.model (EF-25 → EF-29, RG-12, RG-13, D-08, D-10)', () => {
  it('test_ef25_every_status_has_a_label_and_its_own_colour', () => {
    expect(STATUSES.map(statusLabel)).toEqual([
      'Planifié',
      'Confirmé',
      'Arrivé',
      'En consultation',
      'Terminé',
      'Absent',
      'Annulé',
    ]);
    const tones = STATUSES.map((status) => STATUS_TONES[status]);
    expect(new Set(tones).size).toBe(7);
  });

  it('test_rg13_done_cancelled_and_no_show_are_locked', () => {
    expect(STATUSES.filter(isLocked)).toEqual(['done', 'no_show', 'cancelled']);
  });

  it('test_rg12_confirm_from_scheduled_and_cancel_from_scheduled_or_confirmed_only', () => {
    expect(STATUSES.filter(canConfirm)).toEqual(['scheduled']);
    expect(STATUSES.filter(canCancel)).toEqual(['scheduled', 'confirmed']);
  });

  it('test_d08_rights_mirror_the_matrix', () => {
    const secretary = agendaRights({ id: 'u-1', roles: ['SECRETAIRE'] });
    const doctor = agendaRights({ id: DOCTOR_ID, roles: ['MEDECIN'] });
    const manager = agendaRights({ id: 'u-3', roles: ['RESPONSABLE'] });
    const mine = anAppointment();
    const other = anAppointment({ doctor: OTHER_DOCTOR_ID });

    expect(secretary).toEqual({ manage: true, ownDoctorId: null });
    expect(canManageAppointment(secretary, other)).toBe(true);
    expect(canManageAppointment(doctor, mine)).toBe(true);
    expect(canManageAppointment(doctor, other)).toBe(false);
    expect(manager.manage).toBe(false);
    expect(canManageAppointment(manager, mine)).toBe(false);
    expect(canManageAppointment(secretary, anAppointment({ status: 'done' }))).toBe(false);
  });

  it('test_d69_a_combined_account_has_the_widest_agenda_right_of_its_roles', () => {
    expect(agendaRights({ id: DOCTOR_ID, roles: ['MEDECIN', 'RESPONSABLE'] })).toEqual({
      manage: true,
      ownDoctorId: DOCTOR_ID,
    });
    expect(agendaRights({ id: 'u-1', roles: ['SECRETAIRE', 'RESPONSABLE'] })).toEqual({
      manage: true,
      ownDoctorId: null,
    });
    expect(agendaRights(null)).toEqual({ manage: false, ownDoctorId: null });
  });

  it('test_d10_calendar_item_shows_name_type_and_doctor_only', () => {
    const item = toCalendarItem(
      anAppointment({ status: 'confirmed' }),
      agendaRights({ id: 'u-1', roles: ['SECRETAIRE'] }),
      true,
    );
    expect(item).toEqual({
      id: 'a-1',
      start: '2025-07-14T08:00:00Z',
      end: '2025-07-14T08:20:00Z',
      title: 'Youssef Amrani',
      detail: 'Consultation · Karim Benali',
      label: 'Youssef Amrani, le 14/07/2025 de 09:00 à 09:20, Confirmé',
      tone: 'info',
      editable: true,
      badge: { label: 'Confirmé', tone: 'info' },
    });
    const own = toCalendarItem(
      anAppointment(),
      agendaRights({ id: 'u-1', roles: ['SECRETAIRE'] }),
      false,
    );
    expect(own.detail).toBe('Consultation');
  });

  it('test_ef29_cancelled_are_hidden_unless_filtered_and_search_ignores_accents', () => {
    const rows = [
      anAppointment({ id: 'a-1' }),
      anAppointment({ id: 'a-2', status: 'cancelled' }),
      anAppointment({
        id: 'a-3',
        status: 'confirmed',
        patient: {
          id: 'p-2',
          file_number: 'P-2026-00099',
          first_name: 'Hélène',
          last_name: 'Zaïdi',
        },
      }),
    ];
    expect(visibleAppointments(rows, [], []).map((row) => row.id)).toEqual(['a-1', 'a-3']);
    expect(visibleAppointments(rows, ['cancelled'], []).map((row) => row.id)).toEqual(['a-2']);
    expect(visibleAppointments(rows, ['scheduled', 'confirmed'], []).map((row) => row.id)).toEqual([
      'a-1',
      'a-3',
    ]);
    expect(visibleAppointments(rows, [], ['helene']).map((row) => row.id)).toEqual(['a-3']);
    expect(visibleAppointments(rows, [], ['00099']).map((row) => row.id)).toEqual(['a-3']);
  });

  it('test_ef25_url_state_round_trip_and_defaults', () => {
    const state = {
      mode: 'day' as const,
      date: '2026-12-14',
      doctor: DOCTOR_ID,
      risk: 'high' as const,
    };
    const params = convertToParamMap(agendaQueryParams(state));
    expect(parseAgendaState(params, '')).toEqual(state);

    expect(parseAgendaState(convertToParamMap({}), DOCTOR_ID)).toEqual({
      mode: 'week',
      date: '',
      doctor: DOCTOR_ID,
      risk: '',
    });
    expect(
      parseAgendaState(
        convertToParamMap({ mode: 'year', date: '14/07/2025', doctor: 'all', risk: 'urgent' }),
        DOCTOR_ID,
      ),
    ).toEqual({ mode: 'week', date: '', doctor: '', risk: '' });
    expect(parseAgendaState(convertToParamMap({ doctor: "x' or 1=1" }), DOCTOR_ID).doctor).toBe('');
  });

  it('test_ef27_conflict_suggestions_and_labels', () => {
    const conflict = new ApiError(
      409,
      CONFLICT_BODY.code,
      CONFLICT_BODY.message,
      {},
      {
        suggestions: CONFLICT_BODY.suggestions,
      },
    );
    expect(isSlotConflict(conflict)).toBe(true);
    expect(conflictSuggestions(conflict).map(suggestionLabel)).toEqual([
      '14/07/2025 à 09:20',
      '14/07/2025 à 09:40',
      '14/07/2025 à 10:00',
    ]);
    const stale = new ApiError(409, 'stale_version', 'Modifié par X à 10:42', {}, {});
    expect(isSlotConflict(stale)).toBe(false);
    expect(conflictSuggestions(stale)).toEqual([]);
  });

  it('test_ef28_moved_message_names_patient_day_and_time', () => {
    expect(movedMessage('Youssef Amrani', '2025-07-12T09:20:00Z')).toBe(
      'Rendez-vous de Youssef Amrani déplacé au 12/07 à 10:20.',
    );
  });

  it('test_ef25_all_doctors_day_is_open_when_one_doctor_works_it', () => {
    const open = [{ start: '2025-07-14T08:00:00Z', end: '2025-07-14T17:00:00Z' }];
    const day = (date: string, works: boolean, reason: string | null = null) => ({
      date,
      open: works ? open : [],
      busy: [],
      closed_reason: works ? null : reason,
    });
    const merged = mergeAvailability([
      [
        day('2025-07-14', false, 'doctor_on_leave'),
        day('2025-07-13', false, 'outside_opening_hours'),
      ],
      [day('2025-07-14', true), day('2025-07-13', false, 'outside_opening_hours')],
    ]);
    expect(merged.map((row) => [row.date, row.open.length, row.closed_reason])).toEqual([
      ['2025-07-14', 1, null],
      ['2025-07-13', 0, 'outside_opening_hours'],
    ]);
    expect(mergeAvailability([])).toEqual([]);
  });
});
