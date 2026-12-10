import { ChangeDetectionStrategy, Component } from '@angular/core';
import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { Appointment } from '../../core/api/models/appointment';
import { RoleEnum } from '../../core/api/models/role-enum';
import { settle } from '../../core/auth/testing/auth-fakes';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { NavbarStatus } from '../../shell/navbar/navbar-status.service';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { query } from '../../testing/dom';
import { DOCTORS, DOCTOR_ID, anAppointment } from '../agenda/testing/agenda-fixtures';
import {
  FACTORS,
  FORECAST_URL,
  UNAVAILABLE,
  aForecast,
  aForecastItem,
  answerPendingForecasts,
} from '../agenda/testing/noshow-fixtures';
import { REFRESH_MS } from './waiting-room.model';
import { WaitingRoomPage } from './waiting-room.page';

const text = fr.pages.waitingRoom;
/** Monday 14 July 2025, 10:00 in Casablanca (UTC+1). */
const NOW = new Date('2025-07-14T09:00:00Z');
const TODAY = '2025-07-14';
const PAGE = (results: unknown[]) => ({
  count: results.length,
  next: null,
  previous: null,
  results,
});
const FAILED = { status: 500, statusText: 'Error' };
const SERVER_ERROR = { code: 'server_error', message: 'Erreur' };

const BOARD: Appointment[] = [
  anAppointment({ id: 'a-1', status: 'scheduled', start: '2025-07-14T09:20:00Z' }),
  anAppointment({
    id: 'a-2',
    status: 'arrived',
    start: '2025-07-14T08:40:00Z',
    arrived_at: '2025-07-14T08:42:00Z',
    patient: { id: 'p-2', file_number: 'P-2026-00020', first_name: 'Sarah', last_name: 'Bénali' },
    version: 3,
  }),
  anAppointment({
    id: 'a-3',
    status: 'in_consultation',
    start: '2025-07-14T08:20:00Z',
    arrived_at: '2025-07-14T08:15:00Z',
    called_at: '2025-07-14T08:30:00Z',
    patient: { id: 'p-3', file_number: 'P-2026-00030', first_name: 'Omar', last_name: 'Idrissi' },
  }),
  anAppointment({ id: 'a-4', status: 'cancelled' }),
];

@Component({ changeDetection: ChangeDetectionStrategy.OnPush, template: '<p>{{ text }}</p>' })
class ConsultationStub {
  protected readonly text = 'consultation';
}

describe('WaitingRoomPage (EF-31, RG-26, D-42, §9.4)', () => {
  let backend: HttpTestingController;
  let harness: RouterTestingHarness;
  let root: HTMLElement;
  let notifications: NotificationService;

  async function done(): Promise<void> {
    await settle();
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  function calendarRequest(): TestRequest {
    return backend.expectOne((req) => req.url === '/api/appointments/calendar');
  }

  /** Opens the board as `role` and answers the doctors list (the calendar is left open). */
  async function open(role: RoleEnum = 'SECRETAIRE', params = ''): Promise<void> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'salle', component: WaitingRoomPage },
          { path: 'apps/consultations/nouvelle', component: ConsultationStub },
        ]),
        ...shellProviders(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    await signIn(role, role === 'MEDECIN' ? { id: DOCTOR_ID } : {});
    notifications = TestBed.inject(NotificationService);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/salle${params}`, WaitingRoomPage);
    root = harness.routeNativeElement as HTMLElement;
    await done();
    backend.expectOne((req) => req.url === '/api/agenda/doctors').flush(PAGE([...DOCTORS]));
    await done();
  }

  async function openWithBoard(role: RoleEnum = 'SECRETAIRE'): Promise<void> {
    await open(role);
    calendarRequest().flush(BOARD);
    await done();
  }

  function column(key: string): HTMLElement {
    return query(root, `[data-column="${key}"]`);
  }

  function actionOf(key: string): HTMLElement | null {
    return column(key).querySelector<HTMLElement>('[data-testid="card-action"]');
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now: NOW });
  });

  afterEach(() => {
    answerPendingForecasts(backend);
    backend.verify();
    vi.useRealTimers();
  });

  it('test_ef31_doctor_sees_today_board_of_own_patients', async () => {
    await open('MEDECIN');
    const request = calendarRequest();
    expect(request.request.params.get('start')).toBe(TODAY);
    expect(request.request.params.get('end')).toBe(TODAY);
    expect(request.request.params.get('doctor')).toBe(DOCTOR_ID);
    request.flush(BOARD);
    await done();

    expect(query(root, '[data-testid="waiting-subtitle"]').textContent).toContain(
      'Lundi 14 juillet 2025 · Dr Karim Benali',
    );
    expect(column('confirmed').textContent).toContain('Youssef Amrani');
    expect(column('confirmed').textContent).toContain(text.unconfirmed);
    expect(column('arrived').textContent).toContain('Sarah Bénali');
    expect(column('arrived').textContent).toContain('18 min');
    expect(column('in_consultation').textContent).toContain('Omar Idrissi');
    expect(root.querySelectorAll('[data-card-id]')).toHaveLength(3);
    expect(TestBed.inject(NavbarStatus).freshness()).toEqual({
      updatedAt: NOW.getTime(),
      failed: false,
    });
  });

  it('test_ef31_secretary_sees_every_doctor_by_default', async () => {
    await open('SECRETAIRE');
    const request = calendarRequest();
    expect(request.request.params.has('doctor')).toBe(false);
    request.flush(BOARD);
    await done();
    expect(query(root, '[data-testid="waiting-subtitle"]').textContent).not.toContain('Dr ');
    expect(column('confirmed').textContent).toContain('Karim Benali');
  });

  it('test_ef31_kpis_from_the_day', async () => {
    await openWithBoard();
    expect(query(root, '[data-testid="kpi-wait"]').textContent?.trim()).toBe('17 min');
    expect(query(root, '[data-testid="kpi-seen"]').textContent?.trim()).toBe('0 / 3');
    expect(query(root, '[data-testid="kpi-delay"]').textContent?.trim()).toBe('+10 min');
  });

  it('test_ef31_marks_arrival_on_scheduled_card', async () => {
    await openWithBoard();
    const success = vi.spyOn(notifications, 'success');
    const button = actionOf('confirmed') as HTMLButtonElement;
    expect(button.textContent?.trim()).toBe(text.markArrived);
    button.click();
    await done();

    const arrive = backend.expectOne('/api/appointments/a-1/arrive');
    expect(arrive.request.method).toBe('POST');
    expect(arrive.request.body).toEqual({ version: 1 });
    // The card is in its target column, disabled while the server answers.
    expect((actionOf('arrived') as HTMLButtonElement).disabled).toBe(true);

    arrive.flush(anAppointment({ id: 'a-1', status: 'arrived', version: 3 }));
    await done();
    expect(success).toHaveBeenCalledWith(text.arrived('Youssef Amrani'));
    calendarRequest().flush(BOARD);
    await done();
  });

  it('test_ef31_doctor_call_opens_consultation', async () => {
    await openWithBoard('MEDECIN');
    const button = actionOf('arrived') as HTMLButtonElement;
    expect(button.textContent?.trim()).toBe(text.call);
    button.click();
    await done();

    const call = backend.expectOne('/api/appointments/a-2/call');
    expect(call.request.body).toEqual({ version: 3 });
    call.flush(anAppointment({ id: 'a-2', status: 'in_consultation', version: 4 }));
    await done();
    expect(TestBed.inject(Router).url).toBe('/apps/consultations/nouvelle?rendez-vous=a-2');
  });

  it('test_ef31_secretary_call_stays_on_board', async () => {
    await openWithBoard('SECRETAIRE');
    const success = vi.spyOn(notifications, 'success');
    (actionOf('arrived') as HTMLButtonElement).click();
    await done();
    backend
      .expectOne('/api/appointments/a-2/call')
      .flush(anAppointment({ id: 'a-2', status: 'in_consultation', version: 4 }));
    await done();

    expect(TestBed.inject(Router).url).toBe('/salle');
    expect(success).toHaveBeenCalledWith(text.called('Sarah Bénali'));
    calendarRequest().flush(BOARD);
    await done();
  });

  it('test_ef31_open_consultation_only_for_doctor', async () => {
    await openWithBoard('SECRETAIRE');
    expect(actionOf('in_consultation')).toBeNull();
    TestBed.resetTestingModule();

    await openWithBoard('MEDECIN');
    const link = actionOf('in_consultation') as HTMLAnchorElement;
    expect(link.textContent?.trim()).toBe(text.openConsultation);
    expect(link.getAttribute('href')).toBe('/apps/consultations/nouvelle?rendez-vous=a-3');
  });

  it('test_ef31_done_card_offers_create_invoice_to_billing_roles', async () => {
    const finished = {
      ...anAppointment({ id: 'a-5', status: 'done' }),
      consultation: 'c-5',
      invoice: null,
    };
    await open('SECRETAIRE');
    calendarRequest().flush([...BOARD, finished]);
    await done();
    const link = actionOf('done') as HTMLAnchorElement;
    expect(link.textContent?.trim()).toBe(text.createInvoice);
    expect(link.getAttribute('href')).toBe('/apps/billing/nouvelle?consultation=c-5');
    expect(column('done').textContent).toContain(text.toInvoice);
    TestBed.resetTestingModule();

    await open('SECRETAIRE');
    calendarRequest().flush([
      ...BOARD,
      {
        ...finished,
        invoice: { id: 'i-5', number: 'FAC-2026-00005', status: 'paid', status_label: 'Payée' },
      },
    ]);
    await done();
    expect(actionOf('done')).toBeNull();
    expect(column('done').textContent).toContain(text.invoiced);
  });

  it('test_rg26_stale_version_on_call_toasts_and_reloads', async () => {
    await openWithBoard();
    const error = vi.spyOn(notifications, 'error');
    (actionOf('arrived') as HTMLButtonElement).click();
    await done();
    backend
      .expectOne('/api/appointments/a-2/call')
      .flush(
        { code: 'stale_version', message: 'Modifié par Salma Idrissi à 10:42.', fields: {} },
        { status: 409, statusText: 'Conflict' },
      );
    await done();

    expect(error).toHaveBeenCalledWith(text.staleReloaded);
    // Rolled back to its column, and the board is reloaded.
    expect(column('arrived').textContent).toContain('Sarah Bénali');
    calendarRequest().flush(BOARD);
    await done();
  });

  it('test_ef31_refreshes_every_10_seconds', async () => {
    await openWithBoard();
    vi.advanceTimersByTime(REFRESH_MS - 1);
    backend.expectNone((req) => req.url === '/api/appointments/calendar');
    vi.advanceTimersByTime(1);
    calendarRequest().flush([...BOARD, anAppointment({ id: 'a-5', status: 'confirmed' })]);
    await done();
    expect(root.querySelectorAll('[data-card-id]')).toHaveLength(4);
    expect(TestBed.inject(NavbarStatus).freshness()?.updatedAt).toBe(NOW.getTime() + REFRESH_MS);
  });

  it('test_s9_4_failed_refresh_keeps_the_board', async () => {
    await openWithBoard();
    vi.advanceTimersByTime(REFRESH_MS);
    calendarRequest().flush(SERVER_ERROR, FAILED);
    await done();
    expect(root.querySelectorAll('[data-card-id]')).toHaveLength(3);
    expect(root.querySelector('[data-testid="kanban-error"]')).toBeNull();
    expect(TestBed.inject(NavbarStatus).freshness()?.failed).toBe(true);
  });

  it('test_s9_4_initial_error_then_retry', async () => {
    await open();
    calendarRequest().flush(SERVER_ERROR, FAILED);
    await done();
    expect(query(root, '[data-testid="kanban-error"]').textContent).toContain(text.loadError);
    // No refresh in the background while the error is shown.
    vi.advanceTimersByTime(REFRESH_MS);
    backend.expectNone((req) => req.url === '/api/appointments/calendar');

    query(root, '[data-testid="retry"]').click();
    await done();
    calendarRequest().flush(BOARD);
    await done();
    expect(root.querySelectorAll('[data-card-id]')).toHaveLength(3);
  });

  it('test_s9_4_empty_day_offers_the_agenda', async () => {
    await open();
    calendarRequest().flush([]);
    await done();
    const empty = query(root, '[data-testid="kanban-empty"]');
    expect(empty.textContent).toContain(text.emptyTitle);
    expect(query(empty, '[data-testid="empty-action"]').getAttribute('href')).toBe('/apps/agenda');
  });

  it('test_ef31_doctor_filter_in_the_url', async () => {
    await openWithBoard('MEDECIN');
    const select = query<HTMLSelectElement>(root, '[data-testid="doctor-filter"]');
    select.value = '';
    select.dispatchEvent(new Event('change'));
    await done();
    expect(TestBed.inject(Router).url).toBe('/salle?doctor=all');
    expect(calendarRequest().request.params.has('doctor')).toBe(false);
  });

  it('test_s9_4_doctors_error_then_retry', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'salle', component: WaitingRoomPage }]),
        ...shellProviders(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    await signIn('SECRETAIRE');
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/salle', WaitingRoomPage);
    root = harness.routeNativeElement as HTMLElement;
    await done();
    backend.expectOne((req) => req.url === '/api/agenda/doctors').flush(SERVER_ERROR, FAILED);
    calendarRequest().flush(BOARD);
    await done();
    expect(root.textContent).toContain(text.doctorsError);

    query(root, '[data-testid="doctors-retry"]').click();
    await done();
    backend.expectOne((req) => req.url === '/api/agenda/doctors').flush(PAGE([...DOCTORS]));
    await done();
    expect(root.textContent).not.toContain(text.doctorsError);
  });

  it('test_d42_leaving_the_board_clears_the_navbar_indicator', async () => {
    await openWithBoard();
    const status = TestBed.inject(NavbarStatus);
    expect(status.freshness()).not.toBeNull();
    harness.fixture.destroy();
    expect(status.freshness()).toBeNull();
  });

  describe('no-show forecast (EF-74, D-65, §9.4)', () => {
    function forecastRequest(): TestRequest {
      return backend.expectOne((req) => req.url === FORECAST_URL);
    }

    it('test_ef74_badge_on_the_confirmed_card_only_with_its_tooltip', async () => {
      await openWithBoard('MEDECIN');
      const request = forecastRequest();
      expect(request.request.params.get('start')).toBe(TODAY);
      expect(request.request.params.get('end')).toBe(TODAY);
      expect(request.request.params.get('doctor')).toBe(DOCTOR_ID);
      // A skeleton while it loads, on the Planifié card only.
      expect(
        column('confirmed').querySelector('[data-testid="risk-badge-pending"]'),
      ).not.toBeNull();
      request.flush(aForecast([aForecastItem({ appointment: 'a-1', level: 'élevé' })]));
      await done();

      const badge = query(column('confirmed'), '[data-testid="risk-badge"]');
      expect(badge.textContent?.trim()).toBe('Prévision : risque d’absence élevé');
      const tooltip = query(column('confirmed'), '[data-testid="risk-tooltip"]');
      expect(tooltip.textContent).toContain(FACTORS[2]);
      expect(tooltip.textContent).toContain('Appeler le patient pour confirmer');
      expect(tooltip.textContent).toContain('Prévision statistique, pas un fait');
      expect(column('arrived').querySelector('[data-testid="card-risk"]')).toBeNull();
      expect(column('in_consultation').querySelector('[data-testid="card-risk"]')).toBeNull();
      // Nothing is cancelled nor blocked: the card keeps its « Marquer arrivé ».
      expect((actionOf('confirmed') as HTMLButtonElement).disabled).toBe(false);
    });

    it('test_ef74_not_asked_again_on_the_10_second_refresh', async () => {
      await openWithBoard();
      forecastRequest().flush(aForecast([aForecastItem({ appointment: 'a-1', level: 'moyen' })]));
      await done();
      vi.advanceTimersByTime(REFRESH_MS);
      calendarRequest().flush(BOARD);
      await done();
      backend.expectNone((req) => req.url === FORECAST_URL);
      expect(query(column('confirmed'), '[data-testid="risk-badge"]').textContent).toContain(
        'moyen',
      );
    });

    it('test_ef74_refresh_with_a_new_planned_card_asks_the_forecast_again', async () => {
      await openWithBoard();
      forecastRequest().flush(aForecast([aForecastItem({ appointment: 'a-1', level: 'moyen' })]));
      await done();
      vi.advanceTimersByTime(REFRESH_MS);
      calendarRequest().flush([...BOARD, anAppointment({ id: 'a-5', status: 'confirmed' })]);
      await done();
      forecastRequest().flush(
        aForecast([
          aForecastItem({ appointment: 'a-1', level: 'moyen' }),
          aForecastItem({ appointment: 'a-5', level: 'élevé' }),
        ]),
      );
      await done();
      expect(column('confirmed').querySelectorAll('[data-testid="risk-badge"]')).toHaveLength(2);
    });

    it('test_ef74_without_model_prevision_indisponible_is_neutral', async () => {
      await openWithBoard();
      const error = vi.spyOn(notifications, 'error');
      forecastRequest().flush(UNAVAILABLE);
      await done();
      expect(query(root, '[data-testid="forecast-unavailable"]').textContent?.trim()).toBe(
        'Prévision indisponible : aucun modèle entraîné.',
      );
      expect(root.querySelector('[data-testid="risk-badge"]')).toBeNull();
      expect(error).not.toHaveBeenCalled();
      expect(root.querySelectorAll('[data-card-id]')).toHaveLength(3);
    });

    it('test_s9_4_forecast_error_then_reessayer', async () => {
      await openWithBoard();
      forecastRequest().flush(SERVER_ERROR, FAILED);
      await done();
      expect(query(root, '[data-testid="forecast-error"]').textContent).toContain(fr.noshow.error);
      query<HTMLButtonElement>(root, '[data-testid="forecast-retry"]').click();
      await done();
      forecastRequest().flush(aForecast([aForecastItem({ appointment: 'a-1', level: 'faible' })]));
      await done();
      expect(root.querySelector('[data-testid="forecast-error"]')).toBeNull();
      expect(query(root, '[data-testid="risk-badge"]').dataset['level']).toBe('faible');
    });

    it('test_s9_4_empty_day_asks_no_forecast', async () => {
      await open();
      calendarRequest().flush([]);
      await done();
      backend.expectNone((req) => req.url === FORECAST_URL);
    });
  });
});
