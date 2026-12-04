import { PrescriptionLine } from '../../core/api/models/prescription-line';
import { fr } from '../../i18n/fr';
import {
  EMPTY_LINE,
  alertsByLine,
  alertsOf,
  documentRequest,
  justificationError,
  lineForm,
  lineRequest,
  lineValueOf,
  medicationOption,
  prescriptionLabel,
  requiredDocumentFields,
  templateLineRequest,
} from './prescriptions.model';

const text = fr.pages.prescriptions;

function aLine(overrides: Partial<PrescriptionLine> = {}): PrescriptionLine {
  return {
    id: 'l-1',
    position: 1,
    medication: 'm-1',
    medication_name: 'Amoxicilline 500 mg, gélule',
    label: '',
    dosage: '500 mg',
    form: 'gélule',
    posology: '1 gélule 3 fois par jour',
    duration_days: 7,
    quantity: 2,
    display_name: 'Amoxicilline 500 mg',
    override_justification: '',
    ...overrides,
  };
}

describe('prescriptions.model (EF-39, EF-40, EF-42, RG-18)', () => {
  it('test_ef39_catalog_line_sends_the_medication_and_no_label', () => {
    const value = lineValueOf(aLine());
    expect(value.text).toBe('Amoxicilline 500 mg, gélule');
    expect(lineRequest(value)).toEqual({
      medication: 'm-1',
      label: '',
      dosage: '500 mg',
      form: 'gélule',
      posology: '1 gélule 3 fois par jour',
      duration_days: 7,
      quantity: 2,
    });
  });

  it('test_ef39_free_text_line_sends_the_trimmed_label', () => {
    const request = lineRequest({
      ...EMPTY_LINE,
      text: '  Sérum physiologique ',
      posology: ' lavage nasal ',
      duration: '',
    });
    expect(request).toMatchObject({ medication: null, label: 'Sérum physiologique' });
    expect(request.posology).toBe('lavage nasal');
    expect(request.duration_days).toBeNull();
    expect(request.quantity).toBe(1);
    expect('override_justification' in request).toBe(false);
  });

  it('test_rg18_justification_travels_with_the_line_but_never_in_a_favorite', () => {
    const value = lineValueOf(aLine({ override_justification: 'Tolérance documentée en 2024' }));
    expect(lineRequest(value).override_justification).toBe('Tolérance documentée en 2024');
    expect('override_justification' in templateLineRequest(value)).toBe(false);
  });

  it('test_ef39_line_bounds_duration_1_to_365_and_quantity_1_to_999', () => {
    const form = lineForm({ ...EMPTY_LINE, text: 'Paracétamol', posology: '1 cp' });
    expect(form.valid).toBe(true);
    form.controls.duration.setValue('366');
    expect(form.controls.duration.errors).toEqual({ range: text.lines.durationRange });
    form.controls.duration.setValue('0');
    expect(form.controls.duration.invalid).toBe(true);
    form.controls.duration.setValue('2,5');
    expect(form.controls.duration.errors).toEqual({ integer: text.lines.wholeNumber });
    form.controls.duration.setValue('365');
    expect(form.controls.duration.valid).toBe(true);
    form.controls.quantity.setValue('1000');
    expect(form.controls.quantity.errors).toEqual({ range: text.lines.quantityRange });
    form.controls.quantity.setValue('');
    expect(form.controls.quantity.invalid).toBe(true);
  });

  it('test_ef39_medication_or_label_and_posology_are_required', () => {
    const form = lineForm();
    expect(form.controls.text.errors).toEqual({ message: text.lines.medicationRequired });
    expect(form.controls.posology.invalid).toBe(true);
  });

  it('test_rg18_justification_needs_10_characters_after_trimming', () => {
    expect(justificationError('   123456789   ')).toBe(text.allergy.tooShort);
    expect(justificationError(' 1234567890 ')).toBeNull();
  });

  it('test_ef40_alerts_are_grouped_by_line_and_malformed_ones_dropped', () => {
    const alerts = alertsOf({
      alerts: [
        { line: 0, allergy: 'a-1', substance: 'Pénicillines', matched_on: 'class' },
        { line: 0, allergy: 'a-2', substance: 'Amoxicilline', matched_on: 'dci' },
        { line: 2, allergy: 'a-1', substance: 'Pénicillines', matched_on: 'class' },
        { nope: true },
      ],
    });
    expect(alerts).toHaveLength(3);
    const byLine = alertsByLine(alerts);
    expect(byLine.get(0)).toHaveLength(2);
    expect(byLine.get(2)).toHaveLength(1);
    expect(alertsOf({})).toEqual([]);
  });

  it('test_ef39_medication_option_label_and_hint', () => {
    const option = medicationOption({
      id: 'm-1',
      dci: 'Amoxicilline',
      strength: '500 mg',
      form: 'gélule',
      therapeutic_class: 'Pénicillines',
      brand_name: '',
    });
    expect(option.label).toBe('Amoxicilline 500 mg');
    expect(option.hint).toBe('gélule · Pénicillines');
  });

  it('test_rg17_label_shows_the_number_once_validated', () => {
    expect(prescriptionLabel({ number: null })).toBe(text.draftTitle);
    expect(prescriptionLabel({ number: 'ORD-2026-00001' })).toBe('Ordonnance ORD-2026-00001');
  });

  it('test_ef42_document_request_sends_only_the_fields_of_its_template', () => {
    const base = {
      purpose: ' le football ',
      leaveStart: '2026-12-04',
      leaveDays: '3',
      recipient: ' Cardiologue ',
      body: ' Bilan ',
    };
    expect(documentRequest({ ...base, type: 'certificate_aptitude' })).toEqual({
      type: 'certificate_aptitude',
      purpose: 'le football',
      body: 'Bilan',
    });
    expect(documentRequest({ ...base, type: 'certificate_sick_leave' })).toEqual({
      type: 'certificate_sick_leave',
      leave_start: '2026-12-04',
      leave_days: 3,
      body: 'Bilan',
    });
    expect(documentRequest({ ...base, type: 'referral_letter' })).toEqual({
      type: 'referral_letter',
      recipient: 'Cardiologue',
      body: 'Bilan',
    });
    expect(requiredDocumentFields('referral_letter')).toEqual(['recipient', 'body']);
    expect(requiredDocumentFields('certificate_sick_leave')).toEqual(['leaveStart', 'leaveDays']);
  });
});
