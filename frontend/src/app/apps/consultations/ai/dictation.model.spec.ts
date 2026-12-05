import {
  DEFAULT_DICTATION_FIELD,
  DICTATION_FIELDS,
  clockLabel,
  insertAt,
  isDictationField,
  recordingMimeType,
} from './dictation.model';

describe('dictation model (T-51, IA-F2)', () => {
  it('test_ia_f2_inserts_at_the_cursor_with_spaces_between_words', () => {
    expect(insertAt('Toux fièvre', 4, 4, 'sèche depuis 3 jours,')).toEqual({
      value: 'Toux sèche depuis 3 jours, fièvre',
      caret: 26,
    });
  });

  it('test_ia_f2_replaces_the_selection', () => {
    expect(insertAt('TA 120/80 FC 70', 3, 9, '145/92')).toEqual({
      value: 'TA 145/92 FC 70',
      caret: 9,
    });
  });

  it('test_ia_f2_reversed_selection_is_normalized', () => {
    expect(insertAt('TA 120/80 FC 70', 9, 3, '145/92').value).toBe('TA 145/92 FC 70');
  });

  it('test_ia_f2_empty_field_gets_the_text_alone', () => {
    expect(insertAt('', 0, 0, '  Céphalées matinales.  ')).toEqual({
      value: 'Céphalées matinales.',
      caret: 20,
    });
  });

  it('test_ia_f2_appends_after_existing_text_and_keeps_existing_spaces', () => {
    expect(insertAt('Suivi HTA.', 10, 10, 'Bonne observance.').value).toBe(
      'Suivi HTA. Bonne observance.',
    );
    expect(insertAt('Suivi HTA. ', 11, 11, 'Bonne observance.').value).toBe(
      'Suivi HTA. Bonne observance.',
    );
    expect(insertAt('Suivi\nHTA', 6, 6, 'contrôlée').value).toBe('Suivi\ncontrôlée HTA');
  });

  it('test_ia_f2_no_space_against_following_punctuation_or_after_an_opening', () => {
    expect(insertAt('TA 120/80, FC 70', 3, 9, '145/92').value).toBe('TA 145/92, FC 70');
    expect(insertAt('Bilan ()', 7, 7, 'iono').value).toBe('Bilan (iono)');
    expect(insertAt('l’', 2, 2, 'examen').value).toBe('l’examen');
  });

  it('test_ia_f2_out_of_range_cursor_is_clamped', () => {
    expect(insertAt('abc', 99, 99, 'd').value).toBe('abc d');
    expect(insertAt('abc', -5, -5, 'z').value).toBe('z abc');
    expect(insertAt('abc', Number.NaN, Number.NaN, 'd').value).toBe('abc d');
  });

  it('test_ia_f2_dictation_targets_exclude_the_icd10_code', () => {
    expect(DICTATION_FIELDS).not.toContain('icd10_code');
    expect(isDictationField('icd10_code')).toBe(false);
    expect(isDictationField('plan')).toBe(true);
    expect(DEFAULT_DICTATION_FIELD).toBe('anamnesis');
  });

  it('test_ia10_clock_label_is_minutes_and_seconds', () => {
    expect(clockLabel(0)).toBe('0:00');
    expect(clockLabel(9)).toBe('0:09');
    expect(clockLabel(60)).toBe('1:00');
    expect(clockLabel(-3)).toBe('0:00');
  });

  it('test_ia_f2_picks_the_first_recordable_container', () => {
    expect(recordingMimeType((type) => type.startsWith('audio/ogg'))).toBe('audio/ogg;codecs=opus');
    expect(recordingMimeType(() => true)).toBe('audio/webm;codecs=opus');
    expect(recordingMimeType(() => false)).toBeUndefined();
  });
});
