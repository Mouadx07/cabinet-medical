import { fr } from '../../i18n/fr';
import { EMPTY_VALUE, formatMoney } from '../format/format';
import { displayValue, fieldDifferences, sameValue } from './form-view.model';
import { staleSentence } from './stale-version-dialog';

describe('form view model (RG-26)', () => {
  it('test_rg26_compare_keeps_only_labelled_fields_that_differ', () => {
    const rows = fieldDifferences(
      { last_name: 'Amrani', phone: '0611', notes: 'secret', ald: true },
      { last_name: 'Amrani', phone: '0698', notes: 'autre', ald: false },
      { last_name: 'Nom', phone: 'Téléphone', ald: 'ALD' },
    );
    expect(rows).toEqual([
      { field: 'phone', label: 'Téléphone', mine: '0611', theirs: '0698' },
      { field: 'ald', label: 'ALD', mine: fr.formView.yes, theirs: fr.formView.no },
    ]);
  });

  it('test_rg26_s9_5_compare_shows_dates_jj_mm_aaaa_and_formatted_amounts', () => {
    const rows = fieldDifferences(
      { birth_date: '1984-03-14', balance: '450.00', status: 'follow', seen_at: null },
      {
        birth_date: '1984-03-15',
        balance: '1250',
        status: 'active',
        seen_at: '2026-06-12T09:20:00Z',
      },
      {
        birth_date: 'Date de naissance',
        balance: { label: 'Solde dû', format: (value) => formatMoney(value as string) },
        status: {
          label: 'Statut',
          format: (value) => (value === 'follow' ? 'À suivre' : 'Actif'),
        },
        seen_at: 'Dernière visite',
      },
    );
    expect(rows.map((row) => [row.mine, row.theirs])).toEqual([
      ['14/03/1984', '15/03/1984'],
      ['450,00\u00a0MAD', '1\u00a0250,00\u00a0MAD'],
      ['À suivre', 'Actif'],
      [EMPTY_VALUE, '12/06/2026 10:20'],
    ]);
  });

  it('test_rg26_compare_shows_a_dash_for_empty_values', () => {
    expect(displayValue(null)).toBe(EMPTY_VALUE);
    expect(displayValue('')).toBe(EMPTY_VALUE);
    expect(displayValue([])).toBe(EMPTY_VALUE);
    expect(displayValue(['CNSS', 'ALD'])).toBe('CNSS, ALD');
    expect(displayValue(3)).toBe('3');
  });

  it('test_s9_4_same_value_detects_changes_typed_while_saving', () => {
    expect(sameValue({ a: 1, b: ['x'] }, { a: 1, b: ['x'] })).toBe(true);
    expect(sameValue({ a: 1 }, { a: 2 })).toBe(false);
  });

  it('test_rg26_stale_sentence_names_author_and_casablanca_time', () => {
    const now = new Date('2026-06-12T15:00:00Z');
    const stale = {
      modifiedBy: 'Salma Idrissi',
      modifiedAt: '2026-06-12T09:42:00Z',
      message: 'Modifié',
    };
    expect(staleSentence(stale, now)).toBe(
      fr.formView.staleBody('Salma Idrissi', fr.formView.staleAt('10:42')),
    );
    expect(staleSentence(stale, now)).toContain('modifiée par Salma Idrissi à 10:42');
    expect(staleSentence({ ...stale, modifiedAt: '2026-06-10T09:42:00Z' }, now)).toContain(
      'le 10/06/2026 à 10:42',
    );
    expect(staleSentence({ ...stale, modifiedBy: null }, now)).toBe('Modifié');
    expect(staleSentence({ ...stale, modifiedAt: 'n/a' }, now)).toBe('Modifié');
  });
});
