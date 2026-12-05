import { TestBed } from '@angular/core/testing';
import { LucideWallet } from '@lucide/angular';

import { fr } from '../../i18n/fr';
import { query } from '../../testing/dom';
import { KpiCard } from './kpi-card';
import { formatKpiValue, sparkline } from './kpi-card.model';

describe('KpiCard (EF-52 → EF-55)', () => {
  function render(inputs: Record<string, unknown> = {}) {
    const fixture = TestBed.createComponent(KpiCard);
    const all = {
      key: 'no_show_rate',
      label: 'Taux d’absence',
      value: '12.5',
      unit: 'percent',
      formula: 'Absents ÷ (Terminés + Absents)',
      ...inputs,
    };
    for (const [name, value] of Object.entries(all)) {
      fixture.componentRef.setInput(name, value);
    }
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  it('test_ef55_values_in_french_format_by_unit', () => {
    expect(formatKpiValue('12', 'count')).toBe('12');
    expect(formatKpiValue('1250.00', 'amount')).toBe('1 250,00 MAD');
    expect(formatKpiValue('12.5', 'percent')).toBe('12,5 %');
    expect(formatKpiValue('8', 'minutes')).toBe('8,0 min');
    expect(formatKpiValue(null, 'count')).toBe('—');
    expect(formatKpiValue('abc', 'amount')).toBe('—');
  });

  it('test_ef55_formula_shows_on_hover_and_hides_on_leave', () => {
    const { fixture, root } = render();
    const tooltip = query(root, '[data-testid="kpi-formula"]');
    expect(tooltip.hidden).toBe(true);
    root.dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(tooltip.hidden).toBe(false);
    expect(tooltip.getAttribute('role')).toBe('tooltip');
    expect(tooltip.textContent).toContain('Absents ÷ (Terminés + Absents)');
    root.dispatchEvent(new MouseEvent('mouseleave'));
    fixture.detectChanges();
    expect(tooltip.hidden).toBe(true);
  });

  it('test_ef55_formula_shows_on_keyboard_focus_and_escape_hides_it', () => {
    const { fixture, root } = render();
    const button = query<HTMLButtonElement>(root, '[data-testid="kpi-formula-button"]');
    const tooltip = query(root, '[data-testid="kpi-formula"]');
    // Screen readers get the formula as the button's description, hovered or not.
    expect(button.getAttribute('aria-describedby')).toBe(tooltip.id);
    expect(button.getAttribute('aria-label')).toBe(fr.kpi.formulaOf('Taux d’absence'));
    button.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    fixture.detectChanges();
    expect(tooltip.hidden).toBe(false);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(tooltip.hidden).toBe(true);
  });

  it('test_ef55_rate_shows_its_numerator_and_denominator', () => {
    const { root } = render({ numerator: 5, denominator: 40 });
    expect(query(root, '[data-testid="kpi-value"]').textContent?.trim()).toBe('12,5 %');
    expect(query(root, '[data-testid="kpi-ratio"]').textContent?.trim()).toBe('5 sur 40');
  });

  it('test_ef55_count_without_ratio_and_no_data_dash', () => {
    const { root } = render({ unit: 'count', value: null });
    expect(query(root, '[data-testid="kpi-value"]').textContent?.trim()).toBe('—');
    expect(root.querySelector('[data-testid="kpi-ratio"]')).toBeNull();
  });

  it('test_ef54_sparkline_geometry_scales_the_values_into_the_box', () => {
    expect(sparkline([1], 120, 40)).toBeNull();
    expect(sparkline([1, Number.NaN], 120, 40)).toBeNull();
    expect(sparkline([0, 10], 120, 40)).toEqual({
      line: 'M2,38 L118,2',
      area: 'M2,38 L118,2 L118,40 L2,40 Z',
    });
    // A flat series is drawn in the middle.
    expect(sparkline([5, 5, 5], 120, 40)?.line).toBe('M2,20 L60,20 L118,20');
  });

  it('test_ef54_icon_on_a_tinted_tile_and_sparkline_in_token_colours', () => {
    const { root } = render({
      unit: 'amount',
      value: '1550.00',
      icon: LucideWallet,
      tone: 'green',
      trend: [100, 250, 180],
      trendLabel: 'Courbe des 12 derniers mois',
    });
    const tile = query(root, '[data-testid="kpi-icon"]');
    expect(tile.getAttribute('aria-hidden')).toBe('true');
    expect(tile.getAttribute('style')).toContain('var(--mc-tile-green-tint)');
    expect(tile.getAttribute('style')).toContain('var(--mc-tile-green-ink)');
    expect(tile.querySelector('svg')).not.toBeNull();
    const spark = query(root, '[data-testid="kpi-sparkline"]');
    expect(spark.getAttribute('aria-hidden')).toBe('true');
    expect(spark.querySelectorAll('path')).toHaveLength(2);
    expect(query(root, '[data-testid="kpi-trend-label"]').textContent?.trim()).toBe(
      'Courbe des 12 derniers mois',
    );
    expect(query(root, '[data-testid="kpi-label"]').textContent?.trim()).toBe('Taux d’absence');
  });

  it('test_ef54_no_icon_nor_sparkline_without_data', () => {
    const { root } = render({ trend: [42] });
    expect(root.querySelector('[data-testid="kpi-icon"]')).toBeNull();
    expect(root.querySelector('[data-testid="kpi-sparkline"]')).toBeNull();
  });
});
