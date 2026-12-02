import { Allergy } from '../../../core/api/models/allergy';
import { MedicalRecord } from '../../../core/api/models/medical-record';
import { fr } from '../../../i18n/fr';
import {
  MAX_ATTACHMENT_BYTES,
  allergyChips,
  attachmentError,
  bpAbnormal,
  bpSeries,
  fileSize,
  latestBp,
  singleSeries,
  withEntry,
} from './patient-record.model';

const text = fr.pages.patients.record.documents;
const MB = 1024 * 1024;

function file(name: string, size: number, type: string): Pick<File, 'name' | 'size' | 'type'> {
  return { name, size, type };
}

function anAllergy(overrides: Partial<Allergy> = {}): Allergy {
  return {
    id: 'a-1',
    patient: 'p-1',
    substance: 'Pénicillines',
    type: 'drug',
    severity: 'severe',
    is_archived: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    version: 1,
    ...overrides,
  };
}

describe('patient record model (EF-20, EF-23, EF-24, RG-15)', () => {
  it('test_ef24_upload_rejects_11_mb_file_client_side', () => {
    expect(attachmentError(file('scanner.pdf', 11 * MB, 'application/pdf'))).toBe(text.tooLarge);
  });

  it('test_ef24_accepts_exactly_10_mb_and_rejects_one_byte_more', () => {
    expect(MAX_ATTACHMENT_BYTES).toBe(10 * MB);
    expect(attachmentError(file('bilan.pdf', 10 * MB, 'application/pdf'))).toBeNull();
    expect(attachmentError(file('bilan.pdf', 10 * MB + 1, 'application/pdf'))).toBe(text.tooLarge);
  });

  it('test_ef24_accepts_pdf_jpg_png_only', () => {
    expect(attachmentError(file('radio.JPG', 1000, 'image/jpeg'))).toBeNull();
    expect(attachmentError(file('radio.jpeg', 1000, ''))).toBeNull();
    expect(attachmentError(file('ecg.png', 1000, 'image/png'))).toBeNull();
    expect(attachmentError(file('virus.exe', 1000, 'application/x-msdownload'))).toBe(
      text.invalidType,
    );
    expect(attachmentError(file('sans-extension', 1000, 'application/pdf'))).toBe(text.invalidType);
    // Declared type and extension disagree: refused before sending.
    expect(attachmentError(file('faux.pdf', 1000, 'image/png'))).toBe(text.invalidType);
    expect(attachmentError(file('vide.pdf', 0, 'application/pdf'))).toBe(text.emptyFile);
  });

  it('test_ef24_file_size_is_readable', () => {
    expect(fileSize(2.4 * MB)).toBe('2,4 Mo');
    expect(fileSize(830 * 1024)).toBe('830 Ko');
    expect(fileSize(12)).toBe('1 Ko');
  });

  it('test_rg15_blood_pressure_abnormal_from_140_or_90', () => {
    expect(bpAbnormal({ systolic: 139, diastolic: 89 })).toBe(false);
    expect(bpAbnormal({ systolic: 140, diastolic: 80 })).toBe(true);
    expect(bpAbnormal({ systolic: 120, diastolic: 90 })).toBe(true);
  });

  it('test_ef23_series_sorted_oldest_first_latest_bp_last', () => {
    const series = [
      { date: '2026-11-24T09:00:00Z', systolic: 145, diastolic: 92 },
      { date: '2026-06-01T09:00:00Z', systolic: 132, diastolic: 80 },
    ];
    expect(latestBp(series)?.systolic).toBe(145);
    const [systolic, diastolic] = bpSeries(series);
    expect(systolic.points.map((p) => p.value)).toEqual([132, 145]);
    expect(diastolic.points.map((p) => p.value)).toEqual([80, 92]);
    expect(
      singleSeries('Poids', [{ date: '2026-06-01T09:00:00Z', value: '72.40' }])[0].points,
    ).toEqual([{ date: '2026-06-01T09:00:00Z', value: 72.4 }]);
  });

  it('test_ef20_allergy_chips_most_severe_first_archived_left_out', () => {
    const chips = allergyChips([
      anAllergy({ id: 'a-1', substance: 'Arachide', severity: 'moderate' }),
      anAllergy({ id: 'a-2', substance: 'Pénicillines', severity: 'severe' }),
      anAllergy({ id: 'a-3', substance: 'Latex', severity: 'mild', is_archived: true }),
    ]);
    expect(chips).toEqual([
      { label: 'Pénicillines · sévère', severe: true },
      { label: 'Arachide · modérée', severe: false },
    ]);
  });

  it('test_ef19_saved_lines_replace_or_join_their_list', () => {
    const record: MedicalRecord = {
      patient_id: 'p-1',
      antecedents: { medical: [], surgical: [], family: [], habit: [] },
      allergies: [anAllergy()],
      treatments: [],
    };
    const edited = withEntry(record, 'allergy', anAllergy({ severity: 'mild', version: 2 }));
    expect(edited.allergies).toHaveLength(1);
    expect(edited.allergies[0].severity).toBe('mild');

    const antecedent = {
      id: 'x-1',
      patient: 'p-1',
      type: 'medical' as const,
      label: 'Asthme',
      is_archived: false,
      created_at: '',
      updated_at: '',
    };
    const added = withEntry(record, 'antecedent', antecedent);
    expect(added.antecedents.medical.map((a) => a.label)).toEqual(['Asthme']);
    const moved = withEntry(added, 'antecedent', { ...antecedent, type: 'habit' });
    expect(moved.antecedents.medical).toEqual([]);
    expect(moved.antecedents.habit.map((a) => a.label)).toEqual(['Asthme']);
  });
});
