import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { RoleEnum } from '../../core/api/models/role-enum';
import { settle } from '../../core/auth/testing/auth-fakes';
import { fr } from '../../i18n/fr';
import { CHART_FACTORY } from '../../ui/charts/chart-engine';
import { fakeChartFactory } from '../../ui/charts/testing/fake-chart';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import {
  ACTIVITY_URL,
  DOCTORS_URL,
  HEALTH_URL,
  aDoctorBoard,
  aManagerBoard,
  aSecretaryBoard,
  aSystemHealth,
} from './testing/dashboard-fixtures';
import { answerPendingForecasts } from '../agenda/testing/noshow-fixtures';

const text = fr.pages.dashboards;

describe('dashboards routes (US-12: each role sees only its dashboard)', () => {
  // The lazy pages pull @lucide/angular (one 11 MB ES module, ~10 s to import in jsdom, see
  // app.routes.spec.ts): load them once, up front (a load time, not an assertion).
  beforeAll(async () => {
    await import('./system-health.page');
    await import('./activity-dashboard.page');
  }, 180_000);

  async function open(role: RoleEnum) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'apps/dashboards', loadChildren: () => import('./dashboards.routes') },
        ]),
        ...shellProviders(),
        { provide: CHART_FACTORY, useValue: fakeChartFactory([]) },
      ],
    });
    const backend = TestBed.inject(HttpTestingController);
    await signIn(role);
    const harness = await RouterTestingHarness.create();
    // Not awaited yet: the page's first request keeps the app unstable until it is answered.
    const navigation = harness.navigateByUrl('/apps/dashboards');
    return { backend, harness, navigation };
  }

  /** The request to `url` once the lazy page has sent it. */
  async function request(backend: HttpTestingController, url: string): Promise<TestRequest> {
    for (let tick = 0; tick < 50; tick++) {
      const [found] = backend.match((r) => r.url === url);
      if (found) return found;
      await settle();
    }
    throw new Error(`No request to ${url}`);
  }

  function title(harness: RouterTestingHarness): string {
    const root = harness.routeNativeElement as HTMLElement;
    return root.querySelector('[data-testid="dashboard-title"]')?.textContent?.trim() ?? '';
  }

  afterEach(() => {
    answerPendingForecasts(TestBed.inject(HttpTestingController));
    TestBed.inject(HttpTestingController).verify();
  });

  it('test_ef56_admin_gets_the_system_health_and_never_an_activity_dashboard', async () => {
    const { backend, harness, navigation } = await open('ADMIN');
    (await request(backend, HEALTH_URL)).flush(aSystemHealth());
    await navigation;
    backend.expectNone((r) => r.url === ACTIVITY_URL);
    await settle();
    harness.detectChanges();
    expect(title(harness)).toBe(text.health.title);
  });

  const roles = [
    ['SECRETAIRE', aSecretaryBoard(), text.titles.secretary],
    ['MEDECIN', aDoctorBoard(), text.titles.doctor],
    ['RESPONSABLE', aManagerBoard(), text.titles.manager],
  ] as const;

  for (const [role, board, heading] of roles) {
    it(`test_ef52_ef53_ef54_${role.toLowerCase()}_gets_its_own_dashboard_and_no_system_health`, async () => {
      const { backend, harness, navigation } = await open(role);
      if (role === 'RESPONSABLE') {
        (await request(backend, DOCTORS_URL)).flush({ count: 0, results: [] });
      }
      (await request(backend, ACTIVITY_URL)).flush(board);
      await navigation;
      backend.expectNone(HEALTH_URL);
      await settle();
      harness.detectChanges();
      expect(title(harness)).toBe(heading);
      const root = harness.routeNativeElement as HTMLElement;
      expect(root.querySelector('[data-testid="dashboard-export"]') !== null).toBe(
        role === 'RESPONSABLE',
      );
    });
  }
});
