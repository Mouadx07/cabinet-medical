import {
  ChatterEntry,
  authorName,
  changeLine,
  entryTone,
  entryWhen,
  formatChangeValue,
} from './chatter.model';

function change(changes: ChatterEntry['changes']): ChatterEntry {
  return {
    kind: 'change',
    id: '1',
    created_at: '2026-12-01T09:00:00Z',
    author: null,
    changes,
  };
}

describe('chatter model (cahier §9.3, D-13)', () => {
  it('D-13 administrative change shows old → new', () => {
    expect(
      changeLine({
        field: 'phone',
        label: 'Téléphone',
        old: '06 12 34 50 00',
        new: '06 12 34 56 78',
      }),
    ).toBe('Téléphone : 06 12 34 50 00 → 06 12 34 56 78');
  });

  it('D-13 clinical change shows only "champ modifié", never its values', () => {
    const line = changeLine({
      field: 'allergies',
      label: 'Allergies',
      clinical: true,
      // Even if values leaked into the payload, the line must not show them.
      old: 'Pénicilline',
      new: 'Aspirine',
    });
    expect(line).toBe('Allergies : champ modifié');
    expect(line).not.toContain('Pénicilline');
    expect(line).not.toContain('Aspirine');
    expect(line).not.toContain('→');
  });

  it('D-13 §9.5 formats empty values, booleans, ISO dates, numbers and objects', () => {
    expect(formatChangeValue(null)).toBe('—');
    expect(formatChangeValue(undefined)).toBe('—');
    expect(formatChangeValue('')).toBe('—');
    expect(formatChangeValue(true)).toBe('Oui');
    expect(formatChangeValue(false)).toBe('Non');
    expect(formatChangeValue('1984-03-07')).toBe('07/03/1984');
    expect(formatChangeValue(3)).toBe('3');
    expect(formatChangeValue({ city: 'Rabat' })).toBe('{"city":"Rabat"}');
    expect(changeLine({ field: 'email', label: 'E-mail', old: null, new: 'a@b.ma' })).toBe(
      'E-mail : — → a@b.ma',
    );
  });

  it('dot tone: note amber, clinical change indigo, administrative change teal', () => {
    expect(entryTone({ ...change([]), kind: 'note', text: 'Rappeler' })).toBe('warning');
    expect(entryTone(change([{ field: 'allergies', label: 'Allergies', clinical: true }]))).toBe(
      'info',
    );
    expect(entryTone(change([{ field: 'phone', label: 'Téléphone', old: 'a', new: 'b' }]))).toBe(
      'primary',
    );
  });

  it('time is HH:MM today and JJ/MM/AAAA HH:MM before (Africa/Casablanca)', () => {
    const now = new Date('2026-06-12T15:00:00Z');
    expect(entryWhen('2026-06-12T09:42:00Z', now)).toBe('10:42');
    expect(entryWhen('2026-05-20T08:47:00Z', now)).toBe('20/05/2026 09:47');
    // 23:30 UTC on 11/06 is already 12/06 at 00:30 in Casablanca (UTC+1 in June).
    expect(entryWhen('2026-06-11T23:30:00Z', now)).toBe('00:30');
  });

  it('an entry without author is shown as « Système »', () => {
    expect(authorName(change([]))).toBe('Système');
    expect(authorName({ ...change([]), author: { id: 'u1', name: 'Salma Idrissi' } })).toBe(
      'Salma Idrissi',
    );
  });
});
