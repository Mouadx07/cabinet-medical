import { TestBed } from '@angular/core/testing';

import { fr } from '../../i18n/fr';
import { CHART_FACTORY } from '../../ui/charts/chart-engine';
import { FakeChart, fakeChartFactory } from '../../ui/charts/testing/fake-chart';
import { SKELETON_DELAY_MS } from '../../ui/states/loading';
import { SUMMARY_URL, UNAVAILABLE, aSummary } from '../agenda/testing/noshow-fixtures';
import { PageHarness } from '../settings/testing/page-harness';
import { FORECAST_DAYS, NoShowForecastCard, formatAuc } from './noshow-forecast-card';
import { DOCTOR_ID } from './testing/dashboard-fixtures';

const text = fr.pages.dashboards.noshow;

describe('NoShowForecastCard (EF-74, EF-54, EF-55, D-65 (6), §9.4)', () => {
  let page: PageHarness<NoShowForecastCard>;
  let charts: FakeChart[];

  afterEach(() => {
    page.verify();
    vi.useRealTimers();
  });

  async function open(inputs: Record<string, unknown> = {}): Promise<void> {
    charts = [];
    TestBed.configureTestingModule({
      providers: [{ provide: CHART_FACTORY, useValue: fakeChartFactory(charts) }],
    });
    page = new PageHarness(NoShowForecastCard, 'RESPONSABLE');
    await page.render(inputs);
  }

  function summaryRequest() {
    return page.backend.expectOne((r) => r.url === SUMMARY_URL);
  }

  it('test_ef74_expected_absences_and_test_window_with_formulas_model_date_and_auc', async () => {
    await open({ doctor: DOCTOR_ID });
    const request = summaryRequest();
    expect(request.request.params.get('period')).toBe(String(FORECAST_DAYS));
    expect(request.request.params.get('doctor')).toBe(DOCTOR_ID);
    request.flush(aSummary());
    await page.done();

    // Σ probabilities of the coming days; predicted vs actual on the test window.
    expect(page.text('[data-kpi="noshow_expected"] [data-testid="kpi-value"]')).toBe('0,73');
    expect(page.text('[data-kpi="noshow_expected"] [data-testid="kpi-label"]')).toBe(
      text.expected(7),
    );
    expect(page.text('[data-kpi="noshow_predicted"] [data-testid="kpi-value"]')).toBe('4,6');
    expect(page.text('[data-kpi="noshow_actual"] [data-testid="kpi-value"]')).toBe('4');
    expect(page.text('[data-testid="noshow-upcoming"]')).toBe('14 rendez-vous à venir');
    // EF-55: every figure shows its formula on hover.
    for (const [key, formula] of [
      ['noshow_expected', text.expectedFormula],
      ['noshow_predicted', text.predictedFormula],
      ['noshow_actual', text.actualFormula],
    ]) {
      expect(page.text(`[data-kpi="${key}"] [data-testid="kpi-formula"]`)).toContain(formula);
    }
    const weeks = [...page.root.querySelectorAll('[data-testid="noshow-weeks"] tbody tr')].map(
      (row) => row.textContent ?? '',
    );
    expect(weeks).toHaveLength(2);
    expect(weeks[0]).toContain('09/11/2026');
    expect(weeks[0]).toContain('2,4');
    expect(charts).toHaveLength(1);
    expect(page.text('[data-testid="noshow-model"]')).toBe(
      'Modèle entraîné le 07/12/2026 · AUC 0,59 (référence 0,56)',
    );
  });

  it('test_s9_4_skeleton_only_after_300_ms', async () => {
    await open();
    summaryRequest().flush({ code: 'x', message: 'x' }, { status: 500, statusText: 'Error' });
    await page.done();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    page.fixture.nativeElement.querySelector('[data-testid="noshow-retry"]').click();
    page.fixture.detectChanges();
    vi.advanceTimersByTime(SKELETON_DELAY_MS - 1);
    page.fixture.detectChanges();
    expect(page.root.querySelector('[data-testid="noshow-skeleton"]')).toBeNull();
    vi.advanceTimersByTime(1);
    page.fixture.detectChanges();
    expect(page.root.querySelector('[data-testid="noshow-skeleton"]')).not.toBeNull();
    vi.useRealTimers();
    summaryRequest().flush(aSummary());
    await page.done();
    expect(page.root.querySelector('[data-testid="noshow-skeleton"]')).toBeNull();
  });

  it('test_ef74_without_model_prevision_indisponible_is_neutral', async () => {
    await open();
    summaryRequest().flush(UNAVAILABLE);
    await page.done();
    expect(page.text('[data-testid="noshow-unavailable"]')).toBe(
      'Prévision indisponible : aucun modèle entraîné.',
    );
    expect(page.root.querySelector('[role="alert"]')).toBeNull();
    expect(page.root.querySelector('[data-testid="kpi-card"]')).toBeNull();
    expect(page.failure).not.toHaveBeenCalled();
  });

  it('test_s9_4_error_offers_reessayer', async () => {
    await open();
    summaryRequest().flush({ code: 'x', message: 'x' }, { status: 500, statusText: 'Error' });
    await page.done();
    expect(page.text('[data-testid="noshow-error"]')).toContain(text.loadError);
    await page.click('[data-testid="noshow-retry"]');
    summaryRequest().flush(aSummary());
    await page.done();
    expect(page.root.querySelector('[data-testid="noshow-error"]')).toBeNull();
    expect(page.root.querySelectorAll('[data-testid="kpi-card"]')).toHaveLength(3);
  });

  it('test_s9_4_no_upcoming_appointment_shows_zero_and_the_empty_graph', async () => {
    await open();
    summaryRequest().flush(
      aSummary({
        days: [{ date: '2026-12-10', appointments: 0, expected_absences: 0 }],
        test_weeks: [],
      }),
    );
    await page.done();
    expect(page.text('[data-kpi="noshow_expected"] [data-testid="kpi-value"]')).toBe('0');
    expect(page.root.querySelector('[data-testid="noshow-days"]')?.textContent).toContain(
      text.daysEmpty,
    );
    expect(page.root.querySelector('[data-testid="noshow-weeks"]')?.textContent).toContain(
      text.weeksEmpty,
    );
  });

  it('test_ef74_a_new_doctor_filter_reloads', async () => {
    await open();
    summaryRequest().flush(aSummary());
    await page.done();
    page.fixture.componentRef.setInput('doctor', DOCTOR_ID);
    await page.done();
    expect(summaryRequest().request.params.get('doctor')).toBe(DOCTOR_ID);
  });

  it('test_ef74_auc_has_two_decimals', () => {
    expect(formatAuc(0.5912)).toBe('0,59');
    expect(formatAuc(undefined)).toBe('—');
  });
});
