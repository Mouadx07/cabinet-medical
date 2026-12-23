import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';

import { RoleEnum } from '../../core/api/models/role-enum';
import { fr } from '../../i18n/fr';
import { buttonByText, query } from '../../testing/dom';
import { CHART_FACTORY } from '../../ui/charts/chart-engine';
import { FakeChart, fakeChartFactory } from '../../ui/charts/testing/fake-chart';
import { SKELETON_DELAY_MS } from '../../ui/states/loading';
import { PageHarness } from '../settings/testing/page-harness';
import { ActivityDashboardPage } from './activity-dashboard.page';
import {
  ACTIVITY_URL,
  DOCTORS_URL,
  DOCTOR_ID,
  EXPORT_URL,
  aDoctorBoard,
  aManagerBoard,
  aSecretaryBoard,
} from './testing/dashboard-fixtures';
import { SUMMARY_URL, answerPendingForecasts } from '../agenda/testing/noshow-fixtures';

const text = fr.pages.dashboards;

describe('ActivityDashboardPage (EF-52 → EF-55, US-12)', () => {
  let page: PageHarness<ActivityDashboardPage>;
  let charts: FakeChart[];

  afterEach(() => {
    answerPendingForecasts(page.backend);
    page.verify();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function open(
    role: RoleEnum | readonly RoleEnum[],
    inputs: Record<string, unknown> = {},
  ): Promise<void> {
    charts = [];
    TestBed.configureTestingModule({
      providers: [{ provide: CHART_FACTORY, useValue: fakeChartFactory(charts) }],
    });
    page = new PageHarness(ActivityDashboardPage, role);
    await page.render(inputs);
  }

  function flushDoctors(): void {
    page.backend
      .expectOne((r) => r.url === DOCTORS_URL)
      .flush({ count: 1, results: [{ id: DOCTOR_ID, full_name: 'Dr Karim Bennani' }] });
  }

  function cards(): string[] {
    return [...page.root.querySelectorAll('[data-testid="kpi-card"]')].map(
      (card) => card.getAttribute('data-kpi') ?? '',
    );
  }

  it('test_ef52_secretary_sees_only_the_day_dashboard_without_filters_or_export', async () => {
    await open('SECRETAIRE', { period: 'year', doctor: DOCTOR_ID });
    const request = page.backend.expectOne((r) => r.url === ACTIVITY_URL);
    // Always today: no period nor doctor is sent, whatever the URL says.
    expect(request.request.params.keys()).toEqual([]);
    request.flush(aSecretaryBoard());
    await page.done();
    expect(page.text('[data-testid="dashboard-title"]')).toBe(text.titles.secretary);
    expect(cards()).toEqual([
      'appointments_today',
      'waiting_room',
      'collected_today',
      'unpaid',
      'unpaid_invoices',
    ]);
    expect(page.root.querySelector('[data-testid="dashboard-filters"]')).toBeNull();
    expect(page.root.querySelector('[data-testid="dashboard-export"]')).toBeNull();
    expect(page.root.querySelector('[data-testid="trend-graph"]')).toBeNull();
    const graph = page.root.querySelector('[data-testid="breakdown-graph"]');
    expect(graph?.textContent).toContain('Rendez-vous du jour par statut');
    expect(charts).toHaveLength(1);
    // A donut with the day's total, in the agenda's status colours.
    const option = charts[0].options[0] as { series: { type: string }[] };
    expect(option.series[0].type).toBe('pie');
    const rows = [...page.root.querySelectorAll('[data-testid="breakdown-row"]')];
    expect(rows.map((r) => r.getAttribute('data-status'))).toEqual([
      'scheduled',
      'arrived',
      'done',
      'cancelled',
    ]);
    expect(rows[0].textContent).toContain('5');
    expect(rows[0].textContent).toContain('42\u00a0%');
    expect(page.text('[data-testid="breakdown-total"]')).toBe(text.appointmentsTotal(12));
    // Every card has its icon; the secretary has no trend, so no sparkline.
    expect(page.root.querySelectorAll('[data-testid="kpi-icon"]')).toHaveLength(5);
    expect(page.root.querySelector('[data-testid="kpi-sparkline"]')).toBeNull();
    expect(page.text('[data-testid="dashboard-scope"]')).toBe('Aujourd’hui · 05/12/2026');
  });

  it('test_ef53_doctor_sees_own_activity_with_period_but_no_doctor_filter_or_export', async () => {
    await open('MEDECIN', { period: '30d', doctor: DOCTOR_ID });
    const request = page.backend.expectOne((r) => r.url === ACTIVITY_URL);
    expect(request.request.params.get('period')).toBe('30d');
    expect(request.request.params.has('doctor')).toBe(false);
    request.flush(aDoctorBoard());
    await page.done();
    expect(page.text('[data-testid="dashboard-title"]')).toBe(text.titles.doctor);
    expect(cards()).toEqual(['consultations_done', 'patients_seen', 'drafts_pending']);
    expect(page.root.querySelector('[data-testid="filter-period"]')).not.toBeNull();
    expect(page.root.querySelector('[data-testid="filter-doctor"]')).toBeNull();
    expect(page.root.querySelector('[data-testid="dashboard-export"]')).toBeNull();
    expect(page.root.querySelector('mc-graph-view')).toBeNull();
    // The doctor's own dashboard names nobody.
    expect(page.text('[data-testid="dashboard-scope"]')).not.toContain('Bennani');
  });

  it('test_d69_one_role_has_no_dashboard_choice', async () => {
    await open('MEDECIN', { dashboard: 'manager' });
    const request = page.backend.expectOne((r) => r.url === ACTIVITY_URL);
    expect(request.request.params.has('dashboard')).toBe(false);
    request.flush(aDoctorBoard());
    await page.done();
    expect(page.root.querySelector('[data-testid="dashboard-kinds"]')).toBeNull();
  });

  it('test_d69_several_roles_choose_their_dashboard_first_role_by_default', async () => {
    await open(['MEDECIN', 'RESPONSABLE']);
    const request = page.backend.expectOne((r) => r.url === ACTIVITY_URL);
    expect(request.request.params.get('dashboard')).toBe('doctor');
    request.flush(aDoctorBoard());
    await page.done();
    expect(page.text('[data-testid="dashboard-title"]')).toBe(text.titles.doctor);

    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const chips = query(page.root, '[data-testid="dashboard-kinds"]');
    buttonByText(chips, text.titles.manager).click();
    expect(navigate).toHaveBeenLastCalledWith(['/apps/dashboards'], {
      queryParams: { period: null, start: null, end: null, doctor: null, dashboard: 'manager' },
    });
  });

  it('test_d69_dashboard_of_the_url_is_asked_to_the_api', async () => {
    await open(['MEDECIN', 'RESPONSABLE'], { dashboard: 'manager', period: 'month' });
    const request = page.backend.expectOne((r) => r.url === ACTIVITY_URL);
    expect(request.request.params.get('dashboard')).toBe('manager');
    expect(request.request.params.get('period')).toBe('month');
    flushDoctors();
    request.flush(aManagerBoard());
    await page.done();
    expect(page.text('[data-testid="dashboard-title"]')).toBe(text.titles.manager);
    expect(page.root.querySelector('[data-testid="dashboard-export"]')).not.toBeNull();

    // Back to the default dashboard: its name is not written in the URL.
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const chips = query(page.root, '[data-testid="dashboard-kinds"]');
    buttonByText(chips, text.titles.doctor).click();
    expect(navigate).toHaveBeenLastCalledWith(['/apps/dashboards'], {
      queryParams: { period: 'month', start: null, end: null, doctor: null },
    });
  });

  it('test_ef53_period_filter_goes_to_the_url', async () => {
    await open('MEDECIN');
    page.backend.expectOne((r) => r.url === ACTIVITY_URL).flush(aDoctorBoard());
    await page.done();
    expect(page.root.querySelector<HTMLSelectElement>('[data-testid="filter-period"]')?.value).toBe(
      'today',
    );
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    page.type('[data-testid="filter-period"]', '7d');
    await page.click('[data-testid="filter-apply"]');
    expect(navigate).toHaveBeenCalledWith(['/apps/dashboards'], {
      queryParams: { period: '7d', start: null, end: null, doctor: null },
    });
  });

  it('test_ef54_manager_sees_the_indicators_trend_and_filters', async () => {
    await open('RESPONSABLE', { period: 'month', doctor: DOCTOR_ID });
    const request = page.backend.expectOne((r) => r.url === ACTIVITY_URL);
    expect(request.request.params.get('period')).toBe('month');
    expect(request.request.params.get('doctor')).toBe(DOCTOR_ID);
    flushDoctors();
    request.flush(
      aManagerBoard({ doctor: { id: DOCTOR_ID, first_name: 'Karim', last_name: 'Bennani' } }),
    );
    await page.done();
    expect(page.text('[data-testid="dashboard-title"]')).toBe(text.titles.manager);
    expect(cards()).toHaveLength(8);
    expect(page.text('[data-testid="dashboard-scope"]')).toBe(
      'Mois en cours · du 01/12/2026 au 31/12/2026 · Médecin : Karim Bennani',
    );
    expect(page.root.querySelector<HTMLSelectElement>('[data-testid="filter-doctor"]')?.value).toBe(
      DOCTOR_ID,
    );
    const trend = page.root.querySelector('[data-testid="trend-graph"]');
    expect(trend?.textContent).toContain(text.trendHeading);
    expect(trend?.querySelector('[data-testid="graph-measure"]')).not.toBeNull();
    expect(charts).toHaveLength(1);
    // EF-55: every indicator carries its formula.
    const formula = page.root.querySelector(
      '[data-kpi="no_show_rate"] [data-testid="kpi-formula"]',
    );
    expect(formula?.textContent).toContain('Formule de Taux d’absence');
    expect(page.text('[data-kpi="no_show_rate"] [data-testid="kpi-ratio"]')).toBe('5 sur 40');
    // Sparklines only on the indicators the 12-month trend carries.
    const sparked = [...page.root.querySelectorAll('[data-testid="kpi-card"]')]
      .filter((card) => card.querySelector('[data-testid="kpi-sparkline"]'))
      .map((card) => card.getAttribute('data-kpi'));
    expect(sparked).toEqual(['appointments_planned', 'consultations_done', 'revenue', 'collected']);
  });

  it('test_ef54_custom_period_is_checked_before_navigating', async () => {
    await open('RESPONSABLE');
    flushDoctors();
    page.backend.expectOne((r) => r.url === ACTIVITY_URL).flush(aManagerBoard());
    await page.done();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    page.type('[data-testid="filter-period"]', 'custom');
    await page.done();
    page.type('[data-testid="filter-start"]', '2026-11-30');
    page.type('[data-testid="filter-end"]', '2026-11-01');
    await page.click('[data-testid="filter-apply"]');
    expect(page.text('#dashboard-end-error')).toBe(text.endBeforeStart);
    expect(navigate).not.toHaveBeenCalled();
    // Moving the start clears the order error of the end (one check across both fields).
    page.type('[data-testid="filter-start"]', '2026-11-01');
    page.type('[data-testid="filter-doctor"]', DOCTOR_ID);
    await page.click('[data-testid="filter-apply"]');
    expect(navigate).toHaveBeenCalledWith(['/apps/dashboards'], {
      queryParams: { period: 'custom', start: '2026-11-01', end: '2026-11-01', doctor: DOCTOR_ID },
    });
  });

  it('test_ef54_refused_filters_show_inline_errors', async () => {
    await open('RESPONSABLE', { period: 'custom', start: '1999-01-01', end: '2026-11-30' });
    flushDoctors();
    page.backend
      .expectOne((r) => r.url === ACTIVITY_URL)
      .flush(
        {
          code: 'invalid_period',
          message: 'Choisissez une date entre le 01/01/2000 et le 31/12/2099.',
          fields: { start: ['Choisissez une date entre le 01/01/2000 et le 31/12/2099.'] },
        },
        { status: 400, statusText: 'Bad Request' },
      );
    await page.done();
    expect(page.text('#dashboard-start-error')).toBe(
      'Choisissez une date entre le 01/01/2000 et le 31/12/2099.',
    );
    expect(page.text('[data-testid="dashboard-invalid"]')).toBe(text.invalidFilters);
    expect(page.root.querySelector('[data-testid="kpi-grid"]')).toBeNull();
    expect(page.failure).not.toHaveBeenCalled();
  });

  it('test_ef54_csv_export_of_the_filters_in_force', async () => {
    const createObjectURL = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    await open('RESPONSABLE', { period: '7d' });
    flushDoctors();
    page.backend.expectOne((r) => r.url === ACTIVITY_URL).flush(aManagerBoard());
    await page.done();
    await page.click('[data-testid="dashboard-export"]');
    const exportButton = page.root.querySelector<HTMLButtonElement>(
      '[data-testid="dashboard-export"]',
    );
    expect(exportButton?.disabled).toBe(true);
    const request = page.backend.expectOne((r) => r.url === EXPORT_URL);
    expect(request.request.params.get('period')).toBe('7d');
    expect(request.request.responseType).toBe('blob');
    request.flush(new Blob(['Indicateur;Valeur'], { type: 'text/csv' }), {
      headers: { 'Content-Disposition': 'attachment; filename="indicateurs-a-b.csv"' },
    });
    await page.done();
    expect(createObjectURL).toHaveBeenCalled();
    expect(page.success).toHaveBeenCalledWith(text.exported('indicateurs-a-b.csv'));
    expect(exportButton?.disabled).toBe(false);
  });

  it('test_ef54_export_failure_is_told', async () => {
    await open('RESPONSABLE');
    flushDoctors();
    page.backend.expectOne((r) => r.url === ACTIVITY_URL).flush(aManagerBoard());
    await page.done();
    await page.click('[data-testid="dashboard-export"]');
    page.backend
      .expectOne((r) => r.url === EXPORT_URL)
      .flush(new Blob(['{}']), { status: 500, statusText: 'Error' });
    await page.done();
    expect(page.failure).toHaveBeenCalledWith(text.exportError);
  });

  it('test_ef54_doctor_list_failure_is_told', async () => {
    await open('RESPONSABLE');
    page.backend
      .expectOne((r) => r.url === DOCTORS_URL)
      .flush({ code: 'x', message: 'x', fields: {} }, { status: 500, statusText: 'Error' });
    page.backend.expectOne((r) => r.url === ACTIVITY_URL).flush(aManagerBoard());
    await page.done();
    expect(page.text('[data-testid="doctors-error"]')).toBe(text.doctorsError);
    expect(cards()).toHaveLength(8);
  });

  it('test_s9_4_error_with_retry_and_skeleton_only_after_300_ms', async () => {
    await open('SECRETAIRE');
    page.backend
      .expectOne((r) => r.url === ACTIVITY_URL)
      .flush({ code: 'x', message: 'x', fields: {} }, { status: 500, statusText: 'Error' });
    await page.done();
    expect(page.text('[data-testid="dashboard-error"]')).toContain(text.loadError);
    expect(page.failure).not.toHaveBeenCalled();

    // « Réessayer »: no skeleton before 300 ms (no flash), then the skeleton (cahier §9.4).
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    query<HTMLButtonElement>(page.root, '[data-testid="retry"]').click();
    page.fixture.detectChanges();
    vi.advanceTimersByTime(SKELETON_DELAY_MS - 1);
    page.fixture.detectChanges();
    expect(page.root.querySelector('[data-testid="dashboard-skeleton"]')).toBeNull();
    vi.advanceTimersByTime(1);
    page.fixture.detectChanges();
    expect(page.root.querySelector('[data-testid="dashboard-skeleton"]')).not.toBeNull();
    vi.useRealTimers();

    page.backend.expectOne((r) => r.url === ACTIVITY_URL).flush(aSecretaryBoard());
    await page.done();
    expect(page.root.querySelector('[data-testid="dashboard-skeleton"]')).toBeNull();
    expect(page.root.querySelector('[data-testid="dashboard-error"]')).toBeNull();
    expect(cards()).toHaveLength(5);
  });

  it('test_ef74_noshow_card_for_the_responsable_with_the_doctor_filter', async () => {
    await open('RESPONSABLE', { period: 'month', doctor: DOCTOR_ID });
    flushDoctors();
    page.backend.expectOne((r) => r.url === ACTIVITY_URL).flush(aManagerBoard());
    const summary = page.backend.expectOne((r) => r.url === SUMMARY_URL);
    expect(summary.request.params.get('doctor')).toBe(DOCTOR_ID);
    await page.done();
    expect(page.root.querySelector('[data-testid="noshow-card"]')).not.toBeNull();
  });

  it('test_d65_no_noshow_card_nor_request_for_the_secretary_or_the_doctor', async () => {
    await open('SECRETAIRE');
    page.backend.expectOne((r) => r.url === ACTIVITY_URL).flush(aSecretaryBoard());
    await page.done();
    page.backend.expectNone((r) => r.url === SUMMARY_URL);
    expect(page.root.querySelector('[data-testid="noshow-card"]')).toBeNull();
  });
});
