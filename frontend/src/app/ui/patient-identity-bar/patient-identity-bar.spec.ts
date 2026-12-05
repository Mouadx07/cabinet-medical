import { TestBed } from '@angular/core/testing';

import { query } from '../../testing/dom';
import { AllergyChip, PatientIdentityBar } from './patient-identity-bar';

describe('PatientIdentityBar (D-42, EF-18, EF-20, D-11)', () => {
  function render(
    allergies: readonly AllergyChip[] | null,
    extra: Record<string, unknown> = {},
  ): HTMLElement {
    const fixture = TestBed.createComponent(PatientIdentityBar);
    const ref = fixture.componentRef;
    ref.setInput('name', 'Youssef Amrani');
    ref.setInput('initials', 'YA');
    ref.setInput('identityLine', 'Homme · 42 ans');
    ref.setInput('cin', 'CIN BE123456');
    ref.setInput('fileNumber', 'P-2026-00012');
    ref.setInput('phone', '06 12 34 56 78');
    ref.setInput('coverageChips', [{ label: 'CNSS', warning: false }]);
    ref.setInput('allergies', allergies);
    for (const [key, value] of Object.entries(extra)) ref.setInput(key, value);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('test_ef18_bar_shows_identity_file_number_and_coverage', () => {
    const root = render(null);
    expect(query(root, '[data-testid="patient-heading"]').textContent).toContain('Youssef Amrani');
    expect(query(root, '[data-testid="patient-identity"]').textContent).toContain('CIN BE123456');
    expect(query(root, '[data-testid="patient-file-number"]').textContent).toBe('P-2026-00012');
    expect(root.textContent).toContain('CNSS');
  });

  it('test_enf20_a_long_unbroken_name_wraps_instead_of_overflowing', () => {
    // T-50 A-07: a 100-character name without spaces pushed the page past 768 px.
    const root = render(null, { name: 'X'.repeat(100) });
    expect(query(root, '[data-testid="patient-heading"]').classList).toContain('wrap-anywhere');
  });

  it('test_ef20_allergy_chips_in_danger_colour_severe_marked', () => {
    const root = render([
      { label: 'Pénicillines · sévère', severe: true },
      { label: 'Arachide · modérée', severe: false },
    ]);
    const chips = [...root.querySelectorAll<HTMLElement>('[data-testid="allergy-chip"]')];
    expect(chips.map((chip) => chip.textContent?.trim())).toEqual([
      'Pénicillines · sévère',
      'Arachide · modérée',
    ]);
    expect(chips[0].className).toContain('text-danger');
    expect(chips[0].querySelector('svg')).not.toBeNull();
    expect(chips[1].querySelector('svg')).toBeNull();
  });

  it('test_d11_no_allergy_chip_when_allergies_are_not_given', () => {
    const root = render(null);
    expect(root.querySelector('[data-testid="allergy-chips"]')).toBeNull();
    expect(root.textContent).not.toContain('allergie');
  });

  it('test_ef20_no_known_allergy_is_said', () => {
    expect(query(render([]), '[data-testid="allergy-none"]').textContent).toContain(
      'Aucune allergie connue',
    );
  });

  it('test_ef20_unloaded_allergies_are_never_shown_as_none', () => {
    const root = render(null, { allergiesUnavailable: true });
    expect(query(root, '[data-testid="allergy-unavailable"]').textContent).toContain(
      'Allergies non chargées',
    );
    expect(root.querySelector('[data-testid="allergy-none"]')).toBeNull();
  });

  it('test_ef18_next_appointment_line', () => {
    expect(
      query(
        render(null, { nextAppointment: '12/12/2026 à 10:20' }),
        '[data-testid="patient-next-appointment"]',
      ).textContent,
    ).toContain('Prochain rendez-vous : 12/12/2026 à 10:20');
    expect(
      query(render(null, { nextAppointment: null }), '[data-testid="patient-next-appointment"]')
        .textContent,
    ).toContain('Aucun rendez-vous à venir');
    expect(render(null).querySelector('[data-testid="patient-next-appointment"]')).toBeNull();
  });
});
