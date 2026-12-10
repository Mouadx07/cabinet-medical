import { TestBed } from '@angular/core/testing';

import { fr } from '../../i18n/fr';
import { query } from '../../testing/dom';
import { RiskBadge, RiskForecast, RiskLevel, riskSentence, suggestedAction } from './risk-badge';

const text = fr.riskBadge;
const FACTORS = [
  'Rendez-vous pris 21 jours à l’avance',
  'Absences passées : 2 sur 4 rendez-vous',
  'Pas de consentement aux rappels',
];

describe('RiskBadge (EF-74, D-65, WCAG 1.4.1 / 1.4.13)', () => {
  function render(forecast: RiskForecast | null, pending = false) {
    const fixture = TestBed.createComponent(RiskBadge);
    fixture.componentRef.setInput('forecast', forecast);
    fixture.componentRef.setInput('pending', pending);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    return { fixture, root };
  }

  const CASES: readonly [RiskLevel, string, string | null][] = [
    ['faible', 'bg-surface-muted', null],
    ['moyen', 'bg-warning-tint', 'Vérifier que le rappel est prévu'],
    ['élevé', 'bg-danger-tint', 'Appeler le patient pour confirmer'],
  ];

  for (const [level, tint, action] of CASES) {
    it(`test_ef74_level_${level}_reads_as_text_with_its_tooltip_and_suggested_action`, () => {
      const { fixture, root } = render({ level, factors: FACTORS });
      const badge = query<HTMLButtonElement>(root, '[data-testid="risk-badge"]');
      // The text carries the level; the colour only repeats it.
      expect(badge.textContent?.trim()).toBe(`Prévision : risque d’absence ${level}`);
      expect(badge.className).toContain(tint);
      expect(badge.dataset['level']).toBe(level);

      const tooltip = query(root, '[data-testid="risk-tooltip"]');
      expect(tooltip.hidden).toBe(true);
      root.dispatchEvent(new MouseEvent('mouseenter'));
      fixture.detectChanges();
      expect(tooltip.hidden).toBe(false);
      expect(tooltip.getAttribute('role')).toBe('tooltip');
      const factors = [...tooltip.querySelectorAll('[data-testid="risk-factors"] li')].map((li) =>
        li.textContent?.trim(),
      );
      expect(factors).toEqual(FACTORS);
      expect(tooltip.textContent).toContain('Prévision statistique, pas un fait');
      const suggestion = root.querySelector('[data-testid="risk-action"]');
      if (action) {
        expect(suggestion?.textContent).toContain(action);
      } else {
        expect(suggestion).toBeNull();
      }
      root.dispatchEvent(new MouseEvent('mouseleave'));
      fixture.detectChanges();
      expect(tooltip.hidden).toBe(true);
    });
  }

  it('test_ef74_tooltip_shows_on_keyboard_focus_and_escape_hides_it', () => {
    const { fixture, root } = render({ level: 'élevé', factors: FACTORS });
    const badge = query<HTMLButtonElement>(root, '[data-testid="risk-badge"]');
    const tooltip = query(root, '[data-testid="risk-tooltip"]');
    expect(badge.tagName).toBe('BUTTON');
    expect(badge.getAttribute('aria-describedby')).toBe(tooltip.id);
    badge.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    fixture.detectChanges();
    expect(tooltip.hidden).toBe(false);
    expect(badge.getAttribute('aria-expanded')).toBe('true');
    badge.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(tooltip.hidden).toBe(true);
    expect(badge.getAttribute('aria-expanded')).toBe('false');
  });

  it('test_ef74_tooltip_follows_the_badge_when_the_page_scrolls', () => {
    const { fixture, root } = render({ level: 'moyen', factors: FACTORS });
    const badge = query<HTMLButtonElement>(root, '[data-testid="risk-badge"]');
    const rect = (top: number) => ({ top, bottom: top + 24, left: 40 }) as DOMRect;
    const spy = vi.spyOn(badge, 'getBoundingClientRect').mockReturnValue(rect(500));
    badge.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    fixture.detectChanges();
    const tooltip = query(root, '[data-testid="risk-tooltip"]');
    expect(tooltip.style.top).toBe('528px');
    // Tab scrolled the badge into view: the tooltip stays open under it.
    spy.mockReturnValue(rect(100));
    window.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    expect(tooltip.hidden).toBe(false);
    expect(tooltip.style.top).toBe('128px');
  });

  it('test_ef74_wcag_1_4_13_tooltip_is_bridged_to_the_badge_for_the_pointer', () => {
    const { root } = render({ level: 'moyen', factors: FACTORS });
    // The tooltip is inside the badge's host, and a bridge covers the 4 px gap: the pointer
    // moves onto it without a « mouseleave ».
    const tooltip = query(root, '[data-testid="risk-tooltip"]');
    expect(root.contains(tooltip)).toBe(true);
    expect(tooltip.className).toContain('before:-top-1.5');
  });

  it('test_ef74_without_factor_says_so', () => {
    const { fixture, root } = render({ level: 'faible', factors: [] });
    root.dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="risk-factors"]')).toBeNull();
    expect(query(root, '[data-testid="risk-tooltip"]').textContent).toContain(text.noFactor);
  });

  it('test_s9_4_pending_forecast_is_a_skeleton_with_a_label', () => {
    const { root } = render(null, true);
    expect(root.querySelector('[data-testid="risk-badge"]')).toBeNull();
    const skeleton = query(root, '[data-testid="risk-badge-pending"]');
    expect(skeleton.className).toContain('animate-pulse');
    expect(skeleton.getAttribute('aria-label')).toBe(text.pending);
  });

  it('test_ef74_helpers_sentence_and_action', () => {
    expect(riskSentence('élevé')).toBe('Prévision : risque d’absence élevé.');
    expect(suggestedAction('faible')).toBeNull();
    expect(suggestedAction('moyen')).toBe('Vérifier que le rappel est prévu');
  });
});
