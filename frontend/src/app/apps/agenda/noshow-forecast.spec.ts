import { TestBed } from '@angular/core/testing';

import { RoleEnum } from '../../core/api/models/role-enum';
import { fr } from '../../i18n/fr';
import { query } from '../../testing/dom';
import {
  ForecastState,
  ForecastStatus,
  canSeeForecast,
  isForecastable,
  toRiskForecast,
} from './noshow-forecast';
import { FACTORS, aForecastItem } from './testing/noshow-fixtures';

describe('No-show forecast helpers (EF-74, D-65 (6), §9.4)', () => {
  it('test_d65_only_medecin_and_secretaire_see_the_forecast_per_appointment', () => {
    const roles: RoleEnum[] = ['MEDECIN', 'SECRETAIRE', 'RESPONSABLE', 'ADMIN'];
    expect(roles.map((role) => canSeeForecast([role]))).toEqual([true, true, false, false]);
    expect(canSeeForecast(['MEDECIN', 'RESPONSABLE'])).toBe(true);
    expect(canSeeForecast(null)).toBe(false);
  });

  it('test_ef74_only_planned_and_confirmed_appointments_are_forecast', () => {
    expect(isForecastable({ status: 'scheduled' })).toBe(true);
    expect(isForecastable({ status: 'confirmed' })).toBe(true);
    for (const status of ['arrived', 'in_consultation', 'done', 'cancelled', 'no_show'] as const) {
      expect(isForecastable({ status })).toBe(false);
    }
  });

  it('test_ef74_forecast_keeps_the_level_and_the_factor_labels', () => {
    expect(toRiskForecast(aForecastItem({ level: 'moyen' }))).toEqual({
      level: 'moyen',
      factors: FACTORS,
    });
  });

  describe('ForecastStatus', () => {
    function render(state: ForecastState, message?: string) {
      const fixture = TestBed.createComponent(ForecastStatus);
      fixture.componentRef.setInput('state', state);
      if (message) fixture.componentRef.setInput('message', message);
      fixture.detectChanges();
      return { fixture, root: fixture.nativeElement as HTMLElement };
    }

    it('test_s9_4_loading_says_the_forecast_is_computed', () => {
      const { root } = render('loading');
      expect(query(root, '[data-testid="forecast-loading"]').textContent?.trim()).toBe(
        fr.noshow.loading,
      );
    });

    it('test_ef74_unavailable_is_neutral_with_the_api_message', () => {
      const { root } = render('unavailable', 'Prévision indisponible : aucun modèle entraîné.');
      const line = query(root, '[data-testid="forecast-unavailable"]');
      expect(line.textContent?.trim()).toBe('Prévision indisponible : aucun modèle entraîné.');
      expect(line.className).toContain('text-text-muted');
      expect(root.querySelector('[role="alert"]')).toBeNull();
    });

    it('test_s9_4_error_is_an_alert_with_reessayer', () => {
      const { fixture, root } = render('error');
      const retried = vi.fn();
      fixture.componentInstance.retry.subscribe(retried);
      expect(query(root, '[role="alert"]').textContent).toContain(fr.noshow.error);
      query<HTMLButtonElement>(root, '[data-testid="forecast-retry"]').click();
      expect(retried).toHaveBeenCalledOnce();
    });

    it('test_ef74_idle_draws_nothing', () => {
      const { root } = render('idle');
      expect(root.textContent?.trim()).toBe('');
    });
  });
});
