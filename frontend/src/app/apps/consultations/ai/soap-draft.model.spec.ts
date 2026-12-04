import { SoapDraft } from '../../../core/api/models/soap-draft';
import { ConsultationFormValue } from '../consultations.model';
import { aConsultation } from '../testing/consultation-fixtures';
import {
  SECTION_TARGET,
  aiSectionsOf,
  availableSections,
  constantesLine,
  draftValueOf,
  durationLabel,
  notesFromForm,
  sectionText,
} from './soap-draft.model';
import { aSoapDraft } from './testing/soap-draft-fixtures';

function aForm(overrides: Partial<ConsultationFormValue> = {}): ConsultationFormValue {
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

describe('soap-draft.model (IA-F1, RG-19, D-51)', () => {
  it('test_d51_notes_are_the_sections_as_displayed_with_labels', () => {
    const notes = notesFromForm(
      aForm({
        visit_reason: 'Suivi HTA',
        anamnesis: ' Céphalées matinales ',
        examination: 'RAS cardio-pulmonaire',
        diagnosis: 'HTA',
        icd10_code: 'I10',
        plan: 'Bilan rénal',
        systolic: '145',
        diastolic: '92',
        heart_rate: '78',
        temperature: '37,5',
      }),
    );
    expect(notes).toBe(
      [
        'Motif : Suivi HTA',
        'Anamnèse : Céphalées matinales',
        'Examen clinique : RAS cardio-pulmonaire',
        'Diagnostic : HTA (CIM-10 I10)',
        'Conduite à tenir : Bilan rénal',
        'Constantes : TA 145/92 mmHg, FC 78 bpm, Température 37,5 °C',
      ].join('\n'),
    );
  });

  it('test_d51_empty_sections_and_invalid_vitals_are_left_out', () => {
    expect(notesFromForm(aForm())).toBe('');
    // Out of range, not a number, a lone systolic, systolic below diastolic: none sent.
    expect(
      notesFromForm(aForm({ anamnesis: 'Toux', temperature: '44', spo2: 'abc', systolic: '120' })),
    ).toBe('Anamnèse : Toux');
    expect(notesFromForm(aForm({ systolic: '80', diastolic: '90' }))).toBe('');
  });

  it('test_d51_each_section_fills_its_field', () => {
    expect(SECTION_TARGET).toEqual({
      subjectif: 'anamnesis',
      objectif: 'examination',
      analyse: 'diagnosis',
      plan: 'plan',
    });
  });

  it('test_ia_f1_null_or_blank_section_has_no_text', () => {
    const draft: SoapDraft = aSoapDraft({
      analyse: null,
      plan: '  ',
      objectif: { examen: null, constantes: aSoapDraft().objectif.constantes },
    });
    expect(sectionText(draft, 'subjectif')).toContain('Céphalées');
    expect(sectionText(draft, 'objectif')).toBeNull();
    expect(sectionText(draft, 'analyse')).toBeNull();
    expect(sectionText(draft, 'plan')).toBeNull();
    expect(availableSections(draft)).toEqual(['subjectif']);
  });

  it('test_d51_extracted_vitals_line', () => {
    expect(constantesLine(aSoapDraft().objectif.constantes)).toBe(
      'TA 145/92 mmHg, FC 78 bpm, Température 38,2 °C',
    );
    expect(
      constantesLine({
        ta_systolique: 120,
        ta_diastolique: null,
        fc: null,
        temperature: null,
        poids: 72.5,
        spo2: 97,
      }),
    ).toBe('SpO2 97 %, Poids 72,5 kg');
    expect(
      constantesLine({
        ta_systolique: null,
        ta_diastolique: null,
        fc: null,
        temperature: null,
        poids: null,
        spo2: null,
      }),
    ).toBeNull();
  });

  it('test_rg19_ai_sections_keeps_known_fields_once', () => {
    expect(aiSectionsOf({ ai_sections: ['plan', 'anamnesis', 'plan', 'bogus', 3] })).toEqual([
      'plan',
      'anamnesis',
    ]);
    expect(aiSectionsOf({ ai_sections: null })).toEqual([]);
    expect(aiSectionsOf({})).toEqual([]);
    expect(draftValueOf(aConsultation({ ai_sections: ['plan'], plan: 'Bilan' }))).toMatchObject({
      plan: 'Bilan',
      ai_sections: ['plan'],
    });
  });

  it('test_ia06_duration_label', () => {
    expect(durationLabel(11_400)).toBe('11,4 s');
    expect(durationLabel(2_000)).toBe('2 s');
  });
});
