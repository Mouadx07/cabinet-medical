import {
  EMPTY_VALUE,
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  formatPercent,
  formatPhone,
  formatTime,
  sumDecimals,
} from './format';

const NBSP = ' ';

describe('format (cahier §9.5)', () => {
  it('test_rg06_phone_shown_in_pairs', () => {
    expect(formatPhone('0612345678')).toBe(['06', '12', '34', '56', '78'].join(NBSP));
    expect(formatPhone('+212612345678')).toBe(['+212', '6', '12', '34', '56', '78'].join(NBSP));
    expect(formatPhone('')).toBe(EMPTY_VALUE);
    expect(formatPhone(null)).toBe(EMPTY_VALUE);
    expect(formatPhone('12345')).toBe('12345');
  });

  it('test_ef64_rate_shown_as_french_percent', () => {
    expect(formatPercent('70.00')).toBe(`70${NBSP}%`);
    expect(formatPercent('72.50')).toBe(`72,5${NBSP}%`);
    expect(formatPercent(null)).toBe(EMPTY_VALUE);
  });

  it('test_s9_5_money_shows_two_decimals_and_mad', () => {
    expect(formatMoney('1250')).toBe(`1${NBSP}250,00${NBSP}MAD`);
    expect(formatMoney('450.5')).toBe(`450,50${NBSP}MAD`);
    expect(formatMoney(0)).toBe(`0,00${NBSP}MAD`);
    expect(formatMoney('-12.30')).toBe(`-12,30${NBSP}MAD`);
    expect(formatMoney(1234567.891)).toBe(`1${NBSP}234${NBSP}567,89${NBSP}MAD`);
  });

  it('test_s9_5_numbers_group_thousands', () => {
    expect(formatNumber(1250)).toBe(`1${NBSP}250`);
    expect(formatNumber('3.5')).toBe('3,5');
  });

  it('test_s9_5_dates_show_jj_mm_aaaa_in_casablanca', () => {
    expect(formatDate('2026-12-12')).toBe('12/12/2026');
    // Offsets come from the tz database (Casablanca is UTC+1 in June 2026): 23:30 UTC on
    // 30 June is already 1 July in Casablanca.
    expect(formatDate('2026-06-30T23:30:00Z')).toBe('01/07/2026');
    expect(formatDateTime('2026-06-12T09:20:00Z')).toBe('12/06/2026 10:20');
    expect(formatDateTime(new Date('2026-06-01T00:05:00Z'))).toBe('01/06/2026 01:05');
  });

  it('test_rg26_time_shows_hh_mm_in_casablanca', () => {
    expect(formatTime('2026-06-12T09:42:00Z')).toBe('10:42');
    expect(formatTime(new Date('2026-06-30T23:30:00Z'))).toBe('00:30');
    expect(formatTime(null)).toBe(EMPTY_VALUE);
    expect(formatTime('not a date')).toBe(EMPTY_VALUE);
  });

  it('test_s9_3_list_cells_show_a_dash_for_missing_values', () => {
    for (const value of [null, undefined, '']) {
      expect(formatMoney(value)).toBe(EMPTY_VALUE);
      expect(formatDate(value)).toBe(EMPTY_VALUE);
      expect(formatDateTime(value)).toBe(EMPTY_VALUE);
    }
    expect(formatMoney('abc')).toBe(EMPTY_VALUE);
    expect(formatDate('not a date')).toBe(EMPTY_VALUE);
  });

  it('test_s9_3_group_sum_of_decimals_is_exact', () => {
    expect(sumDecimals(['0.1', '0.2'])).toBe('0.3');
    expect(sumDecimals(['250.00', '0.00', '200.00'])).toBe('450.00');
    expect(sumDecimals(['10.10', '-20.25', 3])).toBe('-7.15');
    expect(sumDecimals(['0.05', '-0.10'])).toBe('-0.05');
    expect(sumDecimals([null, '', 'abc', '5'])).toBe('5');
    expect(sumDecimals([])).toBe('0');
  });
});
