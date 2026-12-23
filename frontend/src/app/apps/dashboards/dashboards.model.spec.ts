import { FormControl, FormGroup } from '@angular/forms';

import { fr } from '../../i18n/fr';
import {
  KPI_LOOK,
  STATUS_COLOR_TOKENS,
  apiParams,
  breakdownGraph,
  breakdownRows,
  customPeriodValidator,
  dashboardOf,
  dashboardsOf,
  exportFileName,
  filtersFromUrl,
  filtersToUrl,
  kpiLook,
  kpiTrend,
  monthLabel,
  sameFilters,
  trendGraph,
} from './dashboards.model';
import {
  DOCTOR_ID,
  aDoctorBoard,
  aManagerBoard,
  aSecretaryBoard,
} from './testing/dashboard-fixtures';

describe('dashboards model (EF-52 → EF-56)', () => {
  it('test_us12_one_dashboard_per_role_and_none_for_the_admin', () => {
    expect(dashboardOf(['SECRETAIRE'])).toBe('secretary');
    expect(dashboardOf(['MEDECIN'])).toBe('doctor');
    expect(dashboardOf(['RESPONSABLE'])).toBe('manager');
    expect(dashboardOf(['ADMIN'])).toBeNull();
    expect(dashboardOf(undefined)).toBeNull();
  });

  it('test_d69_several_roles_choose_between_their_dashboards_first_role_by_default', () => {
    expect(dashboardsOf(['MEDECIN', 'RESPONSABLE'])).toEqual(['doctor', 'manager']);
    expect(dashboardOf(['MEDECIN', 'RESPONSABLE'])).toBe('doctor');
    expect(dashboardOf(['MEDECIN', 'RESPONSABLE'], 'manager')).toBe('manager');
    // Hand-edited URL: a dashboard the account does not have is ignored.
    expect(dashboardOf(['MEDECIN', 'RESPONSABLE'], 'secretary')).toBe('doctor');
    expect(dashboardOf(['MEDECIN'], 'manager')).toBe('doctor');
  });

  it('test_ef54_filters_read_from_the_url_drop_malformed_values', () => {
    expect(
      filtersFromUrl({
        period: 'custom',
        start: '2026-11-01',
        end: '2026-11-30',
        doctor: DOCTOR_ID,
      }),
    ).toEqual({ period: 'custom', start: '2026-11-01', end: '2026-11-30', doctor: DOCTOR_ID });
    expect(
      filtersFromUrl({ period: 'week', start: '01/11/2026', end: '2026-11-30', doctor: 'x' }),
    ).toEqual({ period: null, start: null, end: null, doctor: null });
    // Days only go with a custom period.
    expect(filtersFromUrl({ period: '7d', start: '2026-11-01' })).toEqual({
      period: '7d',
      start: null,
      end: null,
      doctor: null,
    });
  });

  it('test_ef54_filters_written_to_the_url_remove_unused_keys', () => {
    expect(filtersToUrl({ period: '30d', start: '2026-11-01', end: null, doctor: null })).toEqual({
      period: '30d',
      start: null,
      end: null,
      doctor: null,
    });
    expect(
      sameFilters(
        { period: '30d', start: '2026-11-01', end: null, doctor: null },
        { period: '30d', start: null, end: null, doctor: null },
      ),
    ).toBe(true);
  });

  it('test_ef52_ef53_ef54_api_params_only_what_the_dashboard_uses', () => {
    const filters = {
      period: 'custom',
      start: '2026-11-01',
      end: '2026-11-30',
      doctor: DOCTOR_ID,
    } as const;
    // EF-52: the secretary's dashboard is always today.
    expect(apiParams(filters, 'secretary')).toEqual({});
    // EF-53: the doctor sees their own activity, never another doctor's.
    expect(apiParams(filters, 'doctor')).toEqual({
      period: 'custom',
      start: '2026-11-01',
      end: '2026-11-30',
    });
    expect(apiParams(filters, 'manager')).toEqual({
      period: 'custom',
      start: '2026-11-01',
      end: '2026-11-30',
      doctor: DOCTOR_ID,
    });
    expect(
      apiParams({ period: null, start: null, end: null, doctor: DOCTOR_ID }, 'manager'),
    ).toEqual({});
  });

  it('test_ef54_custom_period_needs_both_days_in_order', () => {
    const form = new FormGroup(
      {
        period: new FormControl('custom'),
        start: new FormControl(''),
        end: new FormControl(''),
      },
      { validators: customPeriodValidator },
    );
    expect(form.controls.start.errors).toEqual({ required: true });
    expect(form.controls.end.errors).toEqual({ required: true });
    form.patchValue({ start: '2026-11-30', end: '2026-11-01' });
    expect(form.controls.start.errors).toBeNull();
    expect(form.controls.end.errors).toEqual({ order: fr.pages.dashboards.endBeforeStart });
    expect(form.invalid).toBe(true);
    form.patchValue({ end: '2026-11-30' });
    expect(form.valid).toBe(true);
    form.patchValue({ period: 'month', start: '', end: '' });
    expect(form.valid).toBe(true);
  });

  it('test_ef54_trend_as_months_and_four_measures', () => {
    expect(monthLabel('2026-12')).toBe('déc. 2026');
    expect(monthLabel('bad')).toBe('bad');
    const graph = trendGraph(aManagerBoard().trend);
    expect(graph.categories).toEqual(['nov. 2026', 'déc. 2026']);
    expect(graph.measures.map((m) => [m.key, m.unit])).toEqual([
      ['appointments_planned', 'count'],
      ['consultations_done', 'count'],
      ['revenue', 'amount'],
      ['collected', 'amount'],
    ]);
    expect(graph.measures[2].values).toEqual([22000, 24500]);
  });

  it('test_ef52_appointments_by_status_as_graph', () => {
    const graph = breakdownGraph(aSecretaryBoard().breakdowns[0]);
    expect(graph.categories).toEqual(['Planifié', 'Arrivé', 'Terminé', 'Annulé']);
    expect(graph.measures[0].values).toEqual([5, 3, 4, 0]);
  });

  it('test_ef54_export_file_name_from_the_response', () => {
    expect(
      exportFileName('attachment; filename="indicateurs-2026-12-01-2026-12-31.csv"', 'x.csv'),
    ).toBe('indicateurs-2026-12-01-2026-12-31.csv');
    expect(exportFileName(null, 'x.csv')).toBe('x.csv');
  });

  it('test_d42_every_indicator_of_the_api_has_its_icon_and_tile', () => {
    const keys = [aSecretaryBoard(), aDoctorBoard(), aManagerBoard()].flatMap((b) =>
      b.kpis.map((kpi) => kpi.key),
    );
    for (const key of keys) {
      expect(KPI_LOOK[key], key).toBeDefined();
    }
    expect(kpiLook('unknown').tone).toBe('slate');
  });

  it('test_ef54_sparklines_only_for_indicators_of_the_trend', () => {
    const trend = aManagerBoard().trend;
    expect(kpiTrend('appointments_planned', trend)).toEqual([110, 120]);
    expect(kpiTrend('consultations_done', trend)).toEqual([90, 98]);
    expect(kpiTrend('revenue', trend)).toEqual([22000, 24500]);
    expect(kpiTrend('collected', trend)).toEqual([20000, 21000]);
    // The sparkline keeps the last 6 months of the 12.
    const year = Array.from({ length: 12 }, (_, i) => ({ ...trend[0], appointments_planned: i }));
    expect(kpiTrend('appointments_planned', year)).toEqual([6, 7, 8, 9, 10, 11]);
    // No series is made up for the other indicators.
    expect(kpiTrend('no_show_rate', trend)).toEqual([]);
    expect(kpiTrend('unpaid', trend)).toEqual([]);
  });

  it('test_ef52_status_rows_share_and_agenda_colours', () => {
    const rows = breakdownRows(aSecretaryBoard().breakdowns[0]);
    expect(rows.map((r) => [r.key, r.count, r.share, r.tone])).toEqual([
      ['scheduled', 5, 42, 'neutral'],
      ['arrived', 3, 25, 'warning'],
      ['done', 4, 33, 'success'],
      ['cancelled', 0, 0, 'neutral'],
    ]);
    expect(rows[1].token).toBe(STATUS_COLOR_TOKENS.arrived);
    expect(
      breakdownRows({
        key: 'x',
        label: 'x',
        items: [{ key: 'other', label: 'Autre', count: 0 }],
      })[0],
    ).toMatchObject({ share: 0, tone: 'neutral', token: '--mc-color-primary' });
  });
});
