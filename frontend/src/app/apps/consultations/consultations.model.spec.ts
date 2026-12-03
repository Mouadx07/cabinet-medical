import { FormControl, FormGroup } from '@angular/forms';

import { fr } from '../../i18n/fr';
import {
  ConsultationFormValue,
  VITAL_SPECS,
  VitalField,
  abnormalVitals,
  agoLabel,
  bloodPressureError,
  bloodPressureValidator,
  bmiPreview,
  draftChanges,
  earlierReadings,
  formValueOf,
  parseVital,
  systolicPoints,
  toPatch,
  vitalError,
} from './consultations.model';
import { aConsultation } from './testing/consultation-fixtures';

const text = fr.pages.consultations.vitals;

function form(overrides: Partial<ConsultationFormValue> = {}): ConsultationFormValue {
  return {
    systolic: '',
    diastolic: '',
    heart_rate: '',
    temperature: '',
    weight: '',
    height: '',
    spo2: '',
    glycemia: '',
    visit_reason: '',
    anamnesis: '',
    examination: '',
    diagnosis: '',
    icd10_code: '',
    plan: '',
    ...overrides,
  };
}

/** RG-15 boundaries: [field, lowest accepted, highest accepted, just below, just above]. */
const BOUNDARIES: [VitalField, string, string, string, string][] = [
  ['systolic', '50', '260', '49', '261'],
  ['diastolic', '30', '160', '29', '161'],
  ['heart_rate', '20', '250', '19', '251'],
  ['temperature', '32', '43', '31,9', '43,1'],
  ['weight', '0,5', '350', '0,49', '350,01'],
  ['height', '30', '250', '29,9', '250,1'],
  ['spo2', '50', '100', '49', '101'],
  ['glycemia', '0,2', '6', '0,19', '6,01'],
];

describe('consultations.model (EF-34, EF-35, EF-36, RG-15)', () => {
  describe.each(BOUNDARIES)('rg15 range of %s', (field, low, high, below, above) => {
    it(`test_rg15_accepts_${low}_and_${high}`, () => {
      expect(vitalError(field, low)).toBeNull();
      expect(vitalError(field, high)).toBeNull();
    });

    it(`test_rg15_rejects_${below}_and_${above}_with_the_server_s_sentence`, () => {
      const spec = VITAL_SPECS[field];
      expect(vitalError(field, below)).toContain('Valeur hors plage acceptée');
      expect(vitalError(field, above)).toContain(spec.unit);
    });
  });

  it('test_ef35_accepts_the_french_comma_and_an_empty_value', () => {
    expect(parseVital('37,5')).toBe(37.5);
    expect(parseVital(' ')).toBeNull();
    expect(vitalError('temperature', '37,5')).toBeNull();
    expect(vitalError('temperature', '')).toBeNull();
  });

  it('test_ef35_refuses_text_and_more_decimals_than_the_column_keeps', () => {
    expect(vitalError('systolic', '12a')).toBe(text.number);
    expect(vitalError('systolic', '120,5')).toBe(text.decimals(0));
    expect(vitalError('temperature', '37,55')).toBe(text.decimals(1));
  });

  it('test_rg15_systolic_must_be_above_diastolic', () => {
    expect(bloodPressureError('120', '80')).toBeNull();
    expect(bloodPressureError('80', '80')).toBe(text.systolicAbove);
    expect(bloodPressureError('70', '90')).toBe(text.systolicAbove);
    expect(bloodPressureError('120', '')).toBeNull();
    const group = new FormGroup({
      systolic: new FormControl('90'),
      diastolic: new FormControl('100'),
    });
    expect(bloodPressureValidator(group)).toEqual({ bp: text.systolicAbove });
  });

  it('test_rg15_highlights_ta_ge_140_90_temperature_ge_38_and_spo2_lt_94_only', () => {
    expect(
      abnormalVitals(form({ systolic: '139', diastolic: '89', temperature: '37,9', spo2: '94' })),
    ).toEqual([]);
    expect(
      abnormalVitals(form({ systolic: '140', diastolic: '90', temperature: '38', spo2: '93' })),
    ).toEqual(['systolic', 'diastolic', 'temperature', 'spo2']);
    // An invalid value is never highlighted, only reported.
    expect(abnormalVitals(form({ systolic: '300' }))).toEqual([]);
  });

  it('test_ef34_previews_the_bmi_from_weight_and_height', () => {
    expect(bmiPreview('82', '175')).toBe('26,78');
    expect(bmiPreview('82', '')).toBe('');
    expect(bmiPreview('82', '10')).toBe('');
  });

  it('test_ef36_sends_only_the_changed_and_valid_fields', () => {
    const saved = form({ visit_reason: 'Suivi' });
    const current = form({ visit_reason: 'Suivi tension', heart_rate: '300', spo2: '98' });
    expect(draftChanges(current, saved)).toEqual({ visit_reason: 'Suivi tension', spo2: '98' });
    expect(draftChanges(saved, saved)).toEqual({});
  });

  it('test_ef35_sends_systolic_and_diastolic_together_or_not_at_all', () => {
    const saved = form({ systolic: '130', diastolic: '80' });
    expect(draftChanges(form({ systolic: '145', diastolic: '80' }), saved)).toEqual({
      systolic: '145',
      diastolic: '80',
    });
    // systolic ≤ diastolic: the pair waits until it is corrected.
    expect(draftChanges(form({ systolic: '75', diastolic: '80' }), saved)).toEqual({});
    // One half missing is a valid pair (each may be null on the server).
    expect(draftChanges(form({ systolic: '', diastolic: '80' }), saved)).toEqual({
      systolic: '',
      diastolic: '80',
    });
  });

  it('test_rg26_builds_the_patch_with_the_version_and_api_types', () => {
    expect(
      toPatch({ systolic: '145', temperature: '37,5', glycemia: '', plan: 'Contrôle' }, 4),
    ).toEqual({ version: 4, systolic: 145, temperature: '37.5', glycemia: null, plan: 'Contrôle' });
  });

  it('test_ef34_reads_a_saved_consultation_into_the_form_with_french_decimals', () => {
    const value = formValueOf(
      aConsultation({ systolic: 145, temperature: '37.5', weight: null, visit_reason: 'Suivi' }),
    );
    expect(value.systolic).toBe('145');
    expect(value.temperature).toBe('37,5');
    expect(value.weight).toBe('');
    expect(value.visit_reason).toBe('Suivi');
  });

  it('test_d42_trend_earlier_readings_without_this_consultation_then_the_value_typed_now', () => {
    const date = '2026-12-01T09:00:00Z';
    const earlier = earlierReadings(
      [
        { date: '2026-06-01T09:00:00+00:00', systolic: 132, diastolic: 84 },
        { date: '2026-12-01T10:00:00+01:00', systolic: 150, diastolic: 95 },
      ],
      date,
    );
    expect(earlier).toEqual([{ date: '2026-06-01T09:00:00+00:00', systolic: 132, diastolic: 84 }]);
    expect(systolicPoints(earlier, date, '145')).toEqual([
      { date: '2026-06-01T09:00:00+00:00', value: 132 },
      { date, value: 145 },
    ]);
    expect(systolicPoints(earlier, date, '400')).toHaveLength(1);
  });

  it('test_d42_says_how_long_ago_the_previous_reading_was', () => {
    const now = new Date('2026-12-01T09:00:00Z');
    expect(agoLabel('2026-12-01T08:00:00Z', now)).toBe('aujourd’hui');
    expect(agoLabel('2026-11-19T09:00:00Z', now)).toBe('il y a 12 jours');
    expect(agoLabel('2026-06-01T09:00:00Z', now)).toBe('il y a 6 mois');
    expect(agoLabel('2024-11-01T09:00:00Z', now)).toBe('il y a 2 ans');
  });
});
