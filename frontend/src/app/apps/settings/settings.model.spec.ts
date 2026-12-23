import { FormControl } from '@angular/forms';

import { canOpenApp, appById } from '../../core/apps/app-registry';
import { fr } from '../../i18n/fr';
import { ControlPanelState } from '../../ui/control-panel/control-panel.state';
import {
  actsListParams,
  closuresListParams,
  dayErrors,
  doctorLabel,
  durationValidator,
  RATE_PATTERN,
  ruleName,
  rulesListParams,
  toApiDecimal,
  toApiTime,
  toInputDecimal,
  toInputTime,
  typesListParams,
} from './settings.model';

const errors = fr.pages.settings.hours.errors;

function state(overrides: Partial<ControlPanelState> = {}): ControlPanelState {
  return { search: [], filters: [], groupBy: [], view: 'list', page: 1, ...overrides };
}

const open = (day: Partial<Parameters<typeof dayErrors>[0]> = {}) => ({
  is_open: true,
  start: '09:00',
  end: '18:00',
  break_start: '13:00',
  break_end: '14:00',
  ...day,
});

describe('settings model (EF-45, EF-60, EF-61, D-02)', () => {
  it('test_d02_settings_routes_refused_to_other_roles', () => {
    expect(canOpenApp(['RESPONSABLE'], 'settings')).toBe(true);
    for (const role of ['MEDECIN', 'SECRETAIRE', 'ADMIN'] as const) {
      expect(canOpenApp([role], 'settings')).toBe(false);
    }
  });

  it('T-24 T-53 settings app has its seven menus', () => {
    expect(appById('settings')?.menus.map((menu) => menu.path)).toEqual([
      '/apps/settings',
      '/apps/settings/horaires',
      '/apps/settings/fermetures',
      '/apps/settings/types-rendez-vous',
      '/apps/settings/actes',
      '/apps/settings/remboursements',
      '/apps/settings/medecins',
    ]);
  });

  it('test_ef60_valid_day_and_closed_day_have_no_error', () => {
    expect(dayErrors(open())).toEqual({});
    expect(dayErrors(open({ break_start: '', break_end: '' }))).toEqual({});
    expect(dayErrors({ ...open({ start: '', end: '' }), is_open: false })).toEqual({});
  });

  it('test_ef60_invalid_hours_end_equal_or_before_start_rejected', () => {
    expect(dayErrors(open({ end: '09:00' }))).toEqual({ end: errors.endAfterStart });
    expect(dayErrors(open({ end: '08:00' }))).toEqual({ end: errors.endAfterStart });
    expect(dayErrors(open({ start: '' }))).toEqual({ start: errors.required });
  });

  it('test_ef60_break_rules', () => {
    expect(dayErrors(open({ break_end: '13:00' }))).toEqual({
      break_end: errors.breakEndAfterStart,
    });
    expect(dayErrors(open({ break_start: '08:00' }))).toEqual({
      break_start: errors.breakInside,
    });
    expect(dayErrors(open({ break_end: '' }))).toEqual({ break_end: errors.breakBoth });
    expect(dayErrors(open({ break_start: '' }))).toEqual({ break_start: errors.breakBoth });
  });

  it('T-24 converts times and amounts between the API and the inputs', () => {
    expect(toInputTime('09:30:00')).toBe('09:30');
    expect(toInputTime(null)).toBe('');
    expect(toApiTime('')).toBeNull();
    expect(toApiTime('09:30')).toBe('09:30');
    expect(toApiDecimal('250')).toBe('250.00');
    expect(toApiDecimal('150,5')).toBe('150.50');
    expect(toInputDecimal('1250.00')).toBe('1250,00');
  });

  it('test_ef61_duration_bounds_5_120_on_the_5_minute_grid', () => {
    const check = (value: unknown) => durationValidator(new FormControl(value));
    expect(check(20)).toBeNull();
    expect(check(5)).toBeNull();
    expect(check(120)).toBeNull();
    expect(check(null)).toBeNull();
    for (const value of [0, 4, 17, 125]) {
      expect(check(value)).toEqual({ duration: fr.pages.settings.types.durationError });
    }
  });

  it('T-24 builds the list queries from the control panel', () => {
    expect(
      closuresListParams(
        state({ search: ['aid'], filters: ['upcoming', 'kind:leave', 'closure-status:active'] }),
      ),
    ).toEqual({ page: 1, search: 'aid', kind: 'leave', status: 'active', upcoming: true });
    expect(closuresListParams(state({ page: 2 }))).toEqual({ page: 2 });
    expect(actsListParams(state({ filters: ['status:inactive'] }))).toEqual({
      page: 1,
      status: 'inactive',
    });
    expect(typesListParams(state({ search: ['ctrl'] }))).toEqual({ page: 1, search: 'ctrl' });
  });

  it('test_ef64_rules_list_query_and_name', () => {
    expect(
      rulesListParams(
        state({ search: ['cs'], filters: ['to-verify', 'organism:CNSS', 'organism:OTHER'] }),
      ),
    ).toEqual({ page: 1, search: 'cs', organism: 'OTHER', to_verify: true });
    expect(rulesListParams(state({ filters: ['status:active'] }))).toEqual({
      page: 1,
      status: 'active',
    });
    expect(ruleName({ act_code: 'CS', organism: 'OTHER' })).toBe('CS — Assurance privée');
  });

  it('test_ef64_rate_pattern_accepts_0_to_100_with_2_decimals', () => {
    for (const valid of ['0', '70', '72,5', '99.99', '100', '100,00']) {
      expect(RATE_PATTERN.test(valid)).toBe(true);
    }
    for (const invalid of ['100,01', '101', '-1', '7,555', 'abc', '']) {
      expect(RATE_PATTERN.test(invalid)).toBe(false);
    }
  });

  it('test_ef60_closure_without_doctor_concerns_the_whole_clinic', () => {
    expect(doctorLabel({ doctor_name: null })).toBe('Tout le cabinet');
    expect(doctorLabel({ doctor_name: 'Karim Benali' })).toBe('Karim Benali');
  });
});
