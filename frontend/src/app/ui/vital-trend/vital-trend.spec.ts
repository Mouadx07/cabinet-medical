import { TestBed } from '@angular/core/testing';

import { query } from '../../testing/dom';
import { VitalTrend } from './vital-trend';
import { lastMonths, sparkline } from './vital-trend.model';

const NOW = new Date('2026-12-01T12:00:00Z');
const POINTS = [
  { date: '2026-03-01T09:00:00Z', value: 120 }, // more than 6 months ago: not drawn
  { date: '2026-11-24T09:00:00Z', value: 145 },
  { date: '2026-07-10T09:00:00Z', value: 132 },
];

describe('VitalTrend (D-42 « Vital-sign trend »)', () => {
  function render(abnormal: boolean, points = POINTS): HTMLElement {
    const fixture = TestBed.createComponent(VitalTrend);
    fixture.componentRef.setInput('heading', 'Tension artérielle');
    fixture.componentRef.setInput('seriesLabel', 'la tension systolique');
    fixture.componentRef.setInput('unit', 'mmHg');
    fixture.componentRef.setInput('points', points);
    fixture.componentRef.setInput('display', '145/92');
    fixture.componentRef.setInput('threshold', 140);
    fixture.componentRef.setInput('abnormal', abnormal);
    fixture.componentRef.setInput('now', NOW);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('test_d42_trend_keeps_the_last_6_months_oldest_first', () => {
    expect(lastMonths(POINTS, 6, NOW).map((p) => p.value)).toEqual([132, 145]);
  });

  it('test_d42_threshold_line_stays_inside_the_drawing', () => {
    const geometry = sparkline(
      [
        { date: 'a', value: 120 },
        { date: 'b', value: 130 },
      ],
      140,
    );
    expect(geometry.thresholdY).toBe(4); // the threshold is the highest value: top of the box
    expect(geometry.points.split(' ')).toHaveLength(2);
    expect(sparkline([], 140)).toEqual({ points: '', thresholdY: null, last: null });
  });

  it('test_d42_dashed_threshold_and_warning_colour_when_abnormal', () => {
    const root = render(true);

    const threshold = query(root, '[data-testid="vital-trend-threshold"]');
    expect(threshold.getAttribute('stroke-dasharray')).toBe('3 3');
    const value = query(root, '[data-testid="vital-trend-value"]');
    expect(value.textContent?.trim()).toBe('145/92');
    expect(value.className).toContain('text-warning');
    expect(root.textContent).toContain('valeur anormale');
    expect(root.textContent).toContain('Seuil 140 mmHg en pointillé · 6 derniers mois');
    expect(query(root, '[data-testid="vital-trend-chart"]').getAttribute('aria-label')).toBe(
      'Évolution de la tension systolique sur 6 mois, de 132 mmHg à 145 mmHg',
    );
  });

  it('test_d42_normal_value_in_text_colour', () => {
    const value = query(render(false), '[data-testid="vital-trend-value"]');
    expect(value.className).not.toContain('text-warning');
  });

  it('test_d42_no_measure_in_6_months_says_so', () => {
    const root = render(false, [{ date: '2025-01-01T09:00:00Z', value: 120 }]);
    expect(query(root, '[data-testid="vital-trend-empty"]').textContent).toContain(
      'Aucune mesure sur les 6 derniers mois.',
    );
    expect(root.querySelector('svg')).toBeNull();
  });
});
