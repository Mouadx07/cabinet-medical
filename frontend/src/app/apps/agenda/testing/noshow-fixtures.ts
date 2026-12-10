import { HttpTestingController } from '@angular/common/http/testing';

import { NoShowForecast } from '../../../core/api/models/no-show-forecast';
import { NoShowForecastItem } from '../../../core/api/models/no-show-forecast-item';
import { NoShowModel } from '../../../core/api/models/no-show-model';
import { NoShowSummary } from '../../../core/api/models/no-show-summary';
import { fr } from '../../../i18n/fr';

/** Fictitious no-show forecasts (EF-74) for the specs. */
export const FORECAST_URL = '/api/predictions/noshow';
export const SUMMARY_URL = '/api/predictions/noshow/summary';

export const A_MODEL: NoShowModel = {
  version: '20261207-235900',
  trained_at: '2026-12-07T23:59:00Z',
  auc: 0.5912,
  baseline_auc: 0.5634,
  model_kind: 'logistic_regression',
};

export const UNAVAILABLE: NoShowForecast = { available: false, message: fr.noshow.unavailable };

export const FACTORS = [
  'Rendez-vous pris 21 jours à l’avance',
  'Absences passées : 2 sur 4 rendez-vous',
  'Pas de consentement aux rappels',
];

export function aForecastItem(overrides: Partial<NoShowForecastItem> = {}): NoShowForecastItem {
  return {
    appointment: 'a-1',
    start: '2025-07-14T09:20:00Z',
    probability: 0.31,
    level: 'élevé',
    factors: FACTORS.map((label, index) => ({
      feature: (['lead_days', 'past_no_show_rate', 'reminder_consent'] as const)[index],
      label,
    })),
    ...overrides,
  };
}

export function aForecast(results: NoShowForecastItem[]): NoShowForecast {
  return { available: true, model: A_MODEL, results };
}

export function aSummary(overrides: Partial<NoShowSummary> = {}): NoShowSummary {
  return {
    available: true,
    model: A_MODEL,
    days: [
      { date: '2026-12-10', appointments: 8, expected_absences: 0.42 },
      { date: '2026-12-11', appointments: 6, expected_absences: 0.31 },
      { date: '2026-12-12', appointments: 0, expected_absences: 0 },
    ],
    test_weeks: [
      { week_start: '2026-11-09', appointments: 60, predicted: 2.4, actual: 3 },
      { week_start: '2026-11-16', appointments: 58, predicted: 2.2, actual: 1 },
    ],
    ...overrides,
  };
}

/**
 * Answers « no model » to forecast requests a spec about something else left open, before
 * `verify()`: those specs do not test the forecast (its own specs do).
 */
export function answerPendingForecasts(backend: HttpTestingController): void {
  for (const request of backend.match((req) => req.url === FORECAST_URL)) {
    request.flush(UNAVAILABLE);
  }
  for (const request of backend.match((req) => req.url === SUMMARY_URL)) {
    request.flush(UNAVAILABLE);
  }
}
