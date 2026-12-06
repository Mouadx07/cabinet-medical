import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import {
  Router,
  Routes,
  TitleStrategy,
  provideRouter,
  withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { MessageService } from 'primeng/api';

import { routes } from './app.routes';
import { RoleEnum } from './core/api/models';
import { APPS } from './core/apps/app-registry';
import { AUTH_SYNC } from './core/auth/auth-sync';
import { AuthService } from './core/auth/auth.service';
import { FakeAuthSyncHub, sessionFor } from './core/auth/testing/auth-fakes';
import { authInterceptor } from './core/http/auth.interceptor';
import { errorInterceptor } from './core/http/error.interceptor';
import { MedicabTitleStrategy } from './core/routing/title-strategy';
import { fr } from './i18n/fr';

async function navigate(url: string): Promise<{ harness: RouterTestingHarness; text: string }> {
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  harness.detectChanges();
  return { harness, text: (harness.routeNativeElement as HTMLElement).textContent ?? '' };
}

/** Loads every `loadComponent` / `loadChildren` of the tree (and of the loaded children). */
async function preloadLazyRoutes(list: Routes): Promise<void> {
  for (const route of list) {
    await route.loadComponent?.();
    const loaded: unknown = await route.loadChildren?.();
    const children =
      loaded && typeof loaded === 'object' && 'default' in loaded ? loaded.default : loaded;
    if (Array.isArray(children)) {
      await preloadLazyRoutes(children as Routes);
    }
    if (route.children) {
      await preloadLazyRoutes(route.children);
    }
  }
}

/** Protected routes need a session (EF-07): log in through the API first. */
async function signInAs(role: RoleEnum): Promise<void> {
  const done = TestBed.inject(AuthService).login(`${role}@medicab.test`, 'motdepasse-solide');
  TestBed.inject(HttpTestingController).expectOne('/api/auth/login').flush(sessionFor(role));
  await done;
}

describe('app routes', () => {
  // @lucide/angular ships one 11 MB ES module; the first import in jsdom takes ~10 s.
  // Production builds tree-shake it (see `make bundle-size`). Load it once, up front.
  // Under coverage with every suite running in parallel this import alone can take over
  // a minute, hence the generous budget (a load time, not an assertion).
  // The first navigation into a lazy route evaluates its whole chunk (shell, view kit,
  // PrimeNG): seconds in jsdom, more on a busy CPU, which overran the 5 s budget of whichever
  // test navigated there first. Every lazy route is loaded here once, under the same load-time
  // budget; the routes stay lazy (`loadChildren` / `loadComponent`) and the tests still
  // navigate through them.
  beforeAll(async () => {
    await import('@lucide/angular');
    await preloadLazyRoutes(routes);
  }, 180_000);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes, withComponentInputBinding()),
        { provide: TitleStrategy, useClass: MedicabTitleStrategy },
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        MessageService,
        { provide: AUTH_SYNC, useValue: new FakeAuthSyncHub().tab() },
      ],
    });
  });

  afterEach(() => {
    const backend = TestBed.inject(HttpTestingController);
    backend.match('/api/health').forEach((req) => req.flush({ status: 'ok' }));
    // T-13 shell: launcher cards and the systray bell (D-04, D-42).
    backend.match('/api/home').forEach((req) => req.flush({ cards: [] }));
    backend.match('/api/notifications').forEach((req) => req.flush({ items: [], total: 0 }));
    // T-21: the Users app loads its account list.
    backend
      .match((req) => req.url === '/api/users')
      .forEach((req) => req.flush({ count: 0, results: [] }));
    // T-23: the Patients app loads its list.
    backend
      .match((req) => req.url === '/api/patients')
      .forEach((req) => req.flush({ count: 0, results: [] }));
    // T-24: the Paramètres app opens on the clinic header.
    backend
      .match((req) => req.url === '/api/settings/clinic')
      .forEach((req) =>
        req.flush({
          id: 'clinic-1',
          name: 'Cabinet médical',
          address: '',
          phone: '',
          document_mentions: '',
          logo: null,
          updated_at: '2026-12-01T09:00:00Z',
          version: 1,
        }),
      );
    // T-27: the agenda loads its doctors, types and calendar.
    backend
      .match((req) => ['/api/agenda/doctors', '/api/appointment-types'].includes(req.url))
      .forEach((req) => req.flush({ count: 0, next: null, previous: null, results: [] }));
    backend
      .match((req) => req.url === '/api/appointments/calendar')
      .forEach((req) => req.flush([]));
    backend
      .match((req) => req.url === '/api/agenda/availability')
      .forEach((req) => req.flush({ days: [] }));
    // T-28: the day-closing wizard loads today's confirmed appointments.
    backend
      .match((req) => req.url === '/api/appointments/day-closing')
      .forEach((req) => req.flush([]));
    // T-41: the Facturation app loads its invoice list and the totals per status.
    backend
      .match((req) => ['/api/consultations', '/api/prescriptions'].includes(req.url))
      .forEach((req) => req.flush({ count: 0, next: null, previous: null, results: [] }));
    backend
      .match((req) => req.url === '/api/invoices')
      .forEach((req) => req.flush({ count: 0, next: null, previous: null, results: [] }));
    backend.match((req) => req.url === '/api/invoices/summary').forEach((req) => req.flush([]));
    // T-43: the Tableaux de bord app loads the role's dashboard (the system health for the Admin).
    backend
      .match((req) => req.url === '/api/dashboards/activity')
      .forEach((req) =>
        req.flush({
          dashboard: 'doctor',
          period: { key: 'today', label: 'Aujourd’hui', start: '2026-12-05', end: '2026-12-05' },
          doctor: null,
          kpis: [],
          breakdowns: [],
          trend: [],
        }),
      );
    backend
      .match((req) => req.url === '/api/dashboards/system-health')
      .forEach((req) =>
        req.flush({
          services: [],
          version: '1.0.0',
          last_backup_at: null,
          checked_at: '2026-12-05T09:00:00Z',
        }),
      );
    // T-44: the Journal d’audit app loads its events and the choices of its filters.
    backend
      .match((req) => req.url === '/api/audit/events')
      .forEach((req) => req.flush({ count: 0, next: null, previous: null, results: [] }));
    backend
      .match((req) => req.url === '/api/audit/facets')
      .forEach((req) => req.flush({ actors: [], resource_types: [] }));
    backend.verify();
  });

  it('ENF-10 /403 renders the forbidden page', async () => {
    const { text } = await navigate('/403');

    expect(text).toContain(fr.pages.forbidden.heading);
  });

  it('ENF-10 unknown URL renders the 404 page', async () => {
    const { text } = await navigate('/cette-page-n-existe-pas');

    expect(text).toContain(fr.pages.notFound.heading);
    expect(text).toContain(fr.actions.backToLauncher);
    expect(TestBed.inject(Title).getTitle()).toBe(`${fr.pages.notFound.title} · MediCAB`);
  });

  it('ENF-10 unknown sub-route of an app redirects to 404', async () => {
    await signInAs('MEDECIN');
    // `/apps/patients/<x>` opens a file since T-23 (its 404 comes from the API).
    const { text } = await navigate('/apps/patients/archives/inconnu');

    expect(TestBed.inject(Router).url).toBe('/404');
    expect(text).toContain(fr.pages.notFound.heading);
  });

  it('ENF-10 unknown app redirects to 404', async () => {
    await navigate('/apps/stock');

    expect(TestBed.inject(Router).url).toBe('/404');
  });

  it('ENF-27 apps/patients is lazy-loaded and renders the patient list (T-23)', async () => {
    await signInAs('SECRETAIRE');
    const { text } = await navigate('/apps/patients');

    expect(text).toContain(fr.apps.patients);
    expect(text).toContain(fr.pages.patients.newPatient);
    expect(TestBed.inject(Title).getTitle()).toBe('Patients · MediCAB');
  });

  it('ENF-27 apps/consultations is lazy-loaded and renders the consultation list', async () => {
    // Agenda, billing (T-41), dashboards (T-43), audit (T-44), then the consultation and
    // prescription lists replaced the « en construction » placeholder: no app shows it now.
    await signInAs('MEDECIN');
    const { text } = await navigate('/apps/consultations');

    expect(text).toContain(fr.apps.consultations);
    expect(text).toContain(fr.pages.consultations.list.searchLabel);
    expect(TestBed.inject(Title).getTitle()).toBe('Consultations · MediCAB');
  });

  it('test_ef25_agenda_is_lazy_loaded_for_its_roles_and_forbidden_to_admin', async () => {
    await signInAs('ADMIN');
    const { harness } = await navigate('/apps/agenda');
    expect(TestBed.inject(Router).url).toBe('/403');

    await signInAs('SECRETAIRE');
    await harness.navigateByUrl('/apps/agenda');
    harness.detectChanges();
    expect((harness.routeNativeElement as HTMLElement).textContent).toContain(
      fr.pages.agenda.doctorFilter,
    );
    expect(TestBed.inject(Title).getTitle()).toBe('Agenda · MediCAB');
  });

  it('test_ef31_ef32_waiting_room_routes_forbidden_to_responsable_and_admin', async () => {
    const urls = ['/apps/waiting-room', '/apps/waiting-room/cloture'];
    const harness = await RouterTestingHarness.create();
    for (const role of ['RESPONSABLE', 'ADMIN'] as const) {
      await signInAs(role);
      for (const url of urls) {
        await harness.navigateByUrl(url);
        expect(TestBed.inject(Router).url).toBe('/403');
      }
    }
    for (const role of ['SECRETAIRE', 'MEDECIN'] as const) {
      await signInAs(role);
      await harness.navigateByUrl('/apps/waiting-room');
      harness.detectChanges();
      expect(TestBed.inject(Router).url).toBe('/apps/waiting-room');
      expect((harness.routeNativeElement as HTMLElement).textContent).toContain(
        fr.pages.waitingRoom.title,
      );
      await harness.navigateByUrl('/apps/waiting-room/cloture');
      harness.detectChanges();
      expect(TestBed.inject(Router).url).toBe('/apps/waiting-room/cloture');
      expect((harness.routeNativeElement as HTMLElement).textContent).toContain(
        fr.pages.waitingRoom.dayClosing.title,
      );
      expect(TestBed.inject(Title).getTitle()).toBe('Clôture de journée · MediCAB');
    }
  });

  it('test_ef31_consultation_route_opened_by_call_exists_for_doctor', async () => {
    await signInAs('MEDECIN');
    await navigate('/apps/consultations/nouvelle?rendez-vous=a-1');
    expect(TestBed.inject(Router).url).toBe('/apps/consultations/nouvelle?rendez-vous=a-1');
    // T-32: the start page looks up the appointment's consultation (its own spec covers the rest).
    TestBed.inject(HttpTestingController).expectOne('/api/consultations?appointment=a-1');
  });

  it('test_rg30_consultation_routes_doctor_only', async () => {
    const urls = [
      '/apps/consultations/nouvelle?patient=p-1',
      '/apps/consultations/0b6f2c9e-1d2a-4c3b-9e8f-7a6b5c4d3e2f',
    ];
    const harness = await RouterTestingHarness.create();
    for (const role of ['SECRETAIRE', 'RESPONSABLE', 'ADMIN'] as const) {
      await signInAs(role);
      for (const url of urls) {
        await harness.navigateByUrl(url);
        expect(TestBed.inject(Router).url).toBe('/403');
      }
    }
    const { default: consultationRoutes } =
      await import('./apps/consultations/consultations.routes');
    const { unsavedChangesGuard } = await import('./ui/form-view/unsaved-changes.guard');
    const workspace = consultationRoutes.find((route) => route.path === ':id');
    expect(workspace?.canDeactivate).toContain(unsavedChangesGuard);
  });

  it('test_s9_4_agenda_route_has_unsaved_changes_guard', async () => {
    const { default: agendaRoutes } = await import('./apps/agenda/agenda.routes');
    const { unsavedChangesGuard } = await import('./ui/form-view/unsaved-changes.guard');
    expect(
      agendaRoutes.filter((route) => route.canDeactivate?.includes(unsavedChangesGuard)),
    ).toHaveLength(1);
  });

  it('test_ef12_patients_routes_forbidden_to_responsable_and_admin', async () => {
    const urls = [
      '/apps/patients',
      '/apps/patients/archives',
      '/apps/patients/doublons',
      '/apps/patients/new',
      '/apps/patients/0b6f2c9e-1d2a-4c3b-9e8f-7a6b5c4d3e2f',
    ];
    const harness = await RouterTestingHarness.create();
    for (const role of ['RESPONSABLE', 'ADMIN'] as const) {
      await signInAs(role);
      for (const url of urls) {
        await harness.navigateByUrl(url);
        expect(TestBed.inject(Router).url).toBe('/403');
      }
    }
    for (const role of ['SECRETAIRE', 'MEDECIN'] as const) {
      await signInAs(role);
      await harness.navigateByUrl('/apps/patients/doublons');
      harness.detectChanges();
      expect(TestBed.inject(Router).url).toBe('/apps/patients/doublons');
      expect((harness.routeNativeElement as HTMLElement).textContent).toContain(
        fr.pages.patients.merge.title,
      );
    }
  });

  it('test_s9_4_patient_form_and_merge_routes_have_unsaved_changes_guard', async () => {
    const { default: patientRoutes } = await import('./apps/patients/patients.routes');
    const { unsavedChangesGuard } = await import('./ui/form-view/unsaved-changes.guard');
    const guarded = patientRoutes
      .filter((route) => route.canDeactivate?.includes(unsavedChangesGuard))
      .map((route) => route.path);
    expect(guarded).toEqual(['doublons', 'new', ':id']);
  });

  it('ENF-27 every launcher app has a lazy route (10 apps, no AI tile — D-03)', async () => {
    expect(APPS).toHaveLength(10);
    const harness = await RouterTestingHarness.create();
    for (const app of APPS) {
      await signInAs(app.roles[0]);
      await harness.navigateByUrl(app.path);
      harness.detectChanges();
      expect((harness.routeNativeElement as HTMLElement).textContent).toContain(app.label);
    }
  });

  it('ENF-27 / renders the launcher with only the app tiles of the role (T-13)', async () => {
    await signInAs('ADMIN');
    const { harness } = await navigate('/');
    const tiles = (harness.routeNativeElement as HTMLElement).querySelectorAll('a[data-app]');

    expect([...tiles].map((tile) => tile.getAttribute('href'))).toEqual([
      '/apps/dashboards',
      '/apps/audit',
      '/apps/users',
    ]);
  });

  it('ENF-27 /design-system renders the token page in light and dark', async () => {
    const { harness, text } = await navigate('/design-system');
    const element = harness.routeNativeElement as HTMLElement;

    expect(text).toContain(fr.pages.designSystem.heading);
    expect(element.querySelector('[data-theme="light"]')).not.toBeNull();
    expect(element.querySelector('[data-theme="dark"]')).not.toBeNull();
    // UI text in French (the coding conventions §6): tile tones and toast severities are labelled.
    expect(text).toContain(fr.pages.designSystem.tones.teal);
    expect(text).toContain(fr.pages.designSystem.showToast(fr.tokens.danger));
    expect(text).not.toMatch(/\b(teal|coral|amber|slate)\b|« (warn|error) »/);
  });

  it('EF-07 the launcher and the apps are guarded: anonymous → login, wrong role → 403', async () => {
    const harness = await RouterTestingHarness.create();
    const anonymous = harness.navigateByUrl('/');
    await new Promise((resolve) => setTimeout(resolve));
    TestBed.inject(HttpTestingController)
      .expectOne('/api/auth/refresh')
      .flush({ code: 'session_expired', message: 'x' }, { status: 401, statusText: 'x' });
    await anonymous;
    expect(TestBed.inject(Router).url).toBe('/login');

    await signInAs('SECRETAIRE');
    await harness.navigateByUrl('/apps/users');
    expect(TestBed.inject(Router).url).toBe('/403');
    await harness.navigateByUrl('/changer-mot-de-passe');
    expect(TestBed.inject(Router).url).toBe('/changer-mot-de-passe');
  });

  it('ENF-27 /login renders the login form for an anonymous visitor', async () => {
    const navigation = navigate('/login');
    await new Promise((resolve) => setTimeout(resolve));
    TestBed.inject(HttpTestingController)
      .expectOne('/api/auth/refresh')
      .flush({ code: 'session_expired', message: 'x' }, { status: 401, statusText: 'x' });
    const { text } = await navigation;

    expect(text).toContain(fr.pages.login.heading);
    expect(text).toContain(fr.pages.login.submit);
    expect(text).not.toContain(fr.actions.backToLauncher);
  });
});
