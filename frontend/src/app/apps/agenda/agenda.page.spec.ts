import { ChangeDetectionStrategy, Component } from '@angular/core';
import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { Appointment } from '../../core/api/models/appointment';
import { RoleEnum } from '../../core/api/models/role-enum';
import { settle } from '../../core/auth/testing/auth-fakes';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { query, required } from '../../testing/dom';
import { CalendarMove, CalendarView } from '../../ui/calendar-view/calendar-view';
import { SKELETON_DELAY_MS } from '../../ui/states/loading';
import { unsavedChangesGuard } from '../../ui/form-view/unsaved-changes.guard';
import { AgendaPage } from './agenda.page';
import {
  CONFLICT_BODY,
  DOCTORS,
  DOCTOR_ID,
  OTHER_DOCTOR_ID,
  TYPES,
  anAppointment,
} from './testing/agenda-fixtures';
import {
  FACTORS,
  FORECAST_URL,
  UNAVAILABLE,
  aForecast,
  aForecastItem,
  answerPendingForecasts,
} from './testing/noshow-fixtures';

const text = fr.pages.agenda;
const WEEK = { start: '2025-07-14', end: '2025-07-20' };
const PAGE = (results: unknown[]) => ({
  count: results.length,
  next: null,
  previous: null,
  results,
});
const SERVER_ERROR = { code: 'server_error', message: 'Erreur' };
const FAILED = { status: 500, statusText: 'Error' };
const OPEN_DAY = {
  date: '2025-07-14',
  open: [{ start: '2025-07-14T08:00:00Z', end: '2025-07-14T17:00:00Z' }],
  busy: [],
  closed_reason: null,
};

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<p>{{ text }}</p>',
})
class Elsewhere {
  protected readonly text = 'ailleurs';
}

describe('AgendaPage (EF-25 → EF-29, RG-26, D-08, D-10, D-48, §9.4)', () => {
  let backend: HttpTestingController;
  let harness: RouterTestingHarness;
  let root: HTMLElement;
  let notifications: NotificationService;

  async function done(): Promise<void> {
    await settle();
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  /** Opens the agenda at `query` and answers the doctors and types lists. */
  async function open(
    role: RoleEnum = 'SECRETAIRE',
    params = `mode=week&date=2025-07-14&doctor=${DOCTOR_ID}`,
    userId?: string,
    typesFail = false,
  ): Promise<void> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'agenda', component: AgendaPage, canDeactivate: [unsavedChangesGuard] },
          { path: 'ailleurs', component: Elsewhere },
        ]),
        ...shellProviders(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    await signIn(role, userId ? { id: userId } : {});
    notifications = TestBed.inject(NotificationService);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/agenda?${params}`, AgendaPage);
    root = harness.routeNativeElement as HTMLElement;
    await done();
    backend.expectOne((req) => req.url === '/api/agenda/doctors').flush(PAGE([...DOCTORS]));
    await done();
    if (role !== 'RESPONSABLE') {
      const types = backend.expectOne((req) => req.url === '/api/appointment-types');
      if (typesFail) types.flush(SERVER_ERROR, FAILED);
      else types.flush(PAGE([...TYPES]));
    }
    await done();
  }

  function calendarRequest(): TestRequest {
    return backend.expectOne((req) => req.url === '/api/appointments/calendar');
  }

  /** Answers the calendar (and the availability when a doctor is selected). */
  async function answer(
    appointments: Appointment[] = [anAppointment()],
    withDays = true,
  ): Promise<void> {
    calendarRequest().flush(appointments);
    if (withDays) {
      backend
        .expectOne((req) => req.url === '/api/agenda/availability')
        .flush({ days: [OPEN_DAY] });
    }
    await done();
  }

  function calendar(): CalendarView {
    return harness.fixture.debugElement.query(By.directive(CalendarView))
      .componentInstance as CalendarView;
  }

  function move(overrides: Partial<CalendarMove> = {}): CalendarMove {
    return {
      id: 'a-1',
      kind: 'move',
      start: '2025-07-14T09:00:00.000Z',
      minutes: 20,
      previousStart: '2025-07-14T08:00:00Z',
      previousMinutes: 20,
      revert: vi.fn(),
      ...overrides,
    };
  }

  async function drag(change: CalendarMove): Promise<void> {
    calendar().itemMove.emit(change);
    await done();
  }

  afterEach(() => {
    answerPendingForecasts(backend);
    backend.verify();
  });

  it('test_ef25_loads_the_calendar_and_availability_of_the_selected_doctor', async () => {
    await open();
    const request = calendarRequest();
    expect(request.request.params.get('start')).toBe(WEEK.start);
    expect(request.request.params.get('end')).toBe(WEEK.end);
    expect(request.request.params.get('doctor')).toBe(DOCTOR_ID);
    request.flush([anAppointment(), anAppointment({ id: 'a-2', status: 'cancelled' })]);
    const days = backend.expectOne((req) => req.url === '/api/agenda/availability');
    expect(days.request.params.get('doctor')).toBe(DOCTOR_ID);
    expect(days.request.params.get('start')).toBe(WEEK.start);
    days.flush({ days: [OPEN_DAY] });
    await done();

    // Cancelled hidden by default; the doctor is not repeated when one is selected.
    expect(
      calendar()
        .items()
        .map((item) => [item.id, item.detail, item.tone]),
    ).toEqual([['a-1', 'Consultation', 'neutral']]);
    expect(calendar().closed().length).toBeGreaterThan(0);
    expect(root.textContent).toContain(text.cancelledHidden);
    expect(query<HTMLSelectElement>(root, '[data-testid="doctor-filter"]').value).toBe(DOCTOR_ID);
  });

  it('test_enf14_the_url_period_is_asked_for_once_without_waiting_for_the_calendar', async () => {
    // T-58: the page asks for the month of the URL itself; the calendar, once drawn, reports
    // the same range and nothing is asked for a second time (`backend.verify`).
    await open('SECRETAIRE', `mode=month&date=2025-07-14&doctor=${DOCTOR_ID}`);

    const request = calendarRequest();
    expect(request.request.params.get('start')).toBe('2025-06-30');
    expect(request.request.params.get('end')).toBe('2025-08-03');
    request.flush([anAppointment()]);
    backend.expectOne((req) => req.url === '/api/agenda/availability').flush({ days: [OPEN_DAY] });
    await done();
    expect(calendar().mode()).toBe('month');
  });

  it('test_ef25_all_doctors_greys_only_what_no_doctor_works_and_names_the_doctor', async () => {
    await open('SECRETAIRE', 'mode=week&date=2025-07-14&doctor=all');
    const request = calendarRequest();
    expect(request.request.params.has('doctor')).toBe(false);
    request.flush([anAppointment()]);
    // One availability per doctor: Karim Benali on leave, Nadia Tazi working.
    const days = backend.match((req) => req.url === '/api/agenda/availability');
    expect(days.map((req) => req.request.params.get('doctor'))).toEqual([
      DOCTOR_ID,
      OTHER_DOCTOR_ID,
    ]);
    days[0].flush({ days: [{ ...OPEN_DAY, open: [], closed_reason: 'doctor_on_leave' }] });
    days[1].flush({ days: [OPEN_DAY] });
    await done();

    expect(calendar().items()[0].detail).toBe('Consultation · Karim Benali');
    // The day keeps the clinic hours: only before 09:00 and after 18:00 are greyed.
    expect(
      calendar()
        .closed()
        .map((range) => range.wholeDay),
    ).toEqual([false, false]);
  });

  it('test_s9_4_options_error_offers_reessayer_then_focus_moves_on_and_all_doctors_greys_again', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'agenda', component: AgendaPage }]), ...shellProviders()],
    });
    backend = TestBed.inject(HttpTestingController);
    await signIn('SECRETAIRE');
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/agenda?mode=week&date=2025-07-14&doctor=all', AgendaPage);
    root = harness.routeNativeElement as HTMLElement;
    await done();
    backend
      .expectOne((req) => req.url === '/api/agenda/doctors')
      .flush({ code: 'server_error', message: 'Erreur' }, { status: 500, statusText: 'Error' });
    await done();
    backend.expectOne((req) => req.url === '/api/appointment-types').flush(PAGE([...TYPES]));
    await done();
    // Without the doctors list nothing can be greyed: the calendar loads alone.
    calendarRequest().flush([]);
    await done();
    expect(query(root, '[data-testid="options-error"]').textContent).toContain(text.doctorsError);

    const retry = query<HTMLButtonElement>(root, '[data-testid="options-retry"]');
    expect(retry.textContent?.trim()).toBe(text.retry);
    retry.focus();
    retry.click();
    await done();
    // Pending: aria-disabled, so the focus stays on the button (a disabled one would drop it).
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(retry);
    backend.expectOne((req) => req.url === '/api/agenda/doctors').flush(PAGE([...DOCTORS]));
    await done();
    backend.expectOne((req) => req.url === '/api/appointment-types').flush(PAGE([...TYPES]));
    await done();

    expect(root.querySelector('[data-testid="options-error"]')).toBeNull();
    expect(document.activeElement).toBe(query(root, '[data-testid="doctor-filter"]'));
    calendarRequest().flush([]);
    const days = backend.match((req) => req.url === '/api/agenda/availability');
    expect(days.map((req) => req.request.params.get('doctor'))).toEqual([
      DOCTOR_ID,
      OTHER_DOCTOR_ID,
    ]);
    days.forEach((req) => req.flush({ days: [OPEN_DAY] }));
    await done();
    expect(calendar().closed().length).toBeGreaterThan(0);
  });

  /** Answers the retry: the doctors list, then the types (failing again or not). */
  async function answerRetry(typesFail: boolean): Promise<void> {
    backend.expectOne((req) => req.url === '/api/agenda/doctors').flush(PAGE([...DOCTORS]));
    await done();
    const types = backend.expectOne((req) => req.url === '/api/appointment-types');
    if (typesFail) types.flush(SERVER_ERROR, FAILED);
    else types.flush(PAGE([...TYPES]));
    await done();
  }

  it('test_s9_4_types_error_retry_failing_again_keeps_the_alert_and_the_focus', async () => {
    await open('SECRETAIRE', undefined, undefined, true);
    await answer();
    expect(query(root, '[data-testid="options-error"]').textContent).toContain(
      text.form.optionsError,
    );

    const retry = query<HTMLButtonElement>(root, '[data-testid="options-retry"]');
    retry.focus();
    retry.click();
    await done();
    await answerRetry(true);

    expect(query(root, '[data-testid="options-error"]').textContent).toContain(
      text.form.optionsError,
    );
    expect(document.activeElement).toBe(retry);
    expect(retry.hasAttribute('aria-disabled')).toBe(false);
  });

  it('test_s9_4_retry_inside_the_booking_window_moves_focus_to_its_first_field', async () => {
    await open('SECRETAIRE', undefined, undefined, true);
    await answer();
    query<HTMLButtonElement>(root, '[data-testid="new"]').click();
    await done();
    const form = query(document.body, '[data-testid="appointment-form"]');
    const dialog = required(form.closest<HTMLElement>('[role="dialog"]'), 'fenêtre');
    expect(dialog.textContent).toContain(text.form.optionsError);

    const retry = query<HTMLButtonElement>(dialog, '[data-testid="options-retry"]');
    retry.focus();
    retry.click();
    await done();
    await answerRetry(false);

    expect(dialog.querySelector('[data-testid="options-retry"]')).toBeNull();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.matches('input, select, textarea')).toBe(true);
  });

  it('test_ef25_doctor_filter_defaults_to_their_own_agenda', async () => {
    await open('MEDECIN', 'mode=week&date=2025-07-14', DOCTOR_ID);
    const first = calendarRequest();
    expect(first.request.params.get('doctor')).toBe(DOCTOR_ID);
    first.flush([anAppointment()]);
    backend.expectOne((req) => req.url === '/api/agenda/availability').flush({ days: [OPEN_DAY] });
    await done();

    const select = query<HTMLSelectElement>(root, '[data-testid="doctor-filter"]');
    expect(select.value).toBe(DOCTOR_ID);
    select.value = OTHER_DOCTOR_ID;
    select.dispatchEvent(new Event('change'));
    await done();
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toContain(`doctor=${OTHER_DOCTOR_ID}`);
    const second = calendarRequest();
    expect(second.request.params.get('doctor')).toBe(OTHER_DOCTOR_ID);
    second.flush([]);
    backend.expectOne((req) => req.url === '/api/agenda/availability').flush({ days: [] });
    await done();
  });

  it('test_ef25_loading_state_shows_the_skeleton_after_300_ms', async () => {
    await open();
    await answer();
    // Fake timers for the next load: the 300 ms are counted by the test, not by how fast the
    // page opens under load (the real clock made this test flaky in the full suite).
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      (harness.routeDebugElement?.componentInstance as AgendaPage).reload();
      harness.detectChanges();
      expect(root.querySelector('[data-testid="calendar-skeleton"]')).toBeNull();
      vi.advanceTimersByTime(SKELETON_DELAY_MS - 1);
      harness.detectChanges();
      expect(root.querySelector('[data-testid="calendar-skeleton"]')).toBeNull();
      vi.advanceTimersByTime(1);
      harness.detectChanges();
      expect(root.querySelector('[data-testid="calendar-skeleton"]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
    await answer();
    expect(root.querySelector('[data-testid="calendar-skeleton"]')).toBeNull();
  });

  it('test_ef25_error_state_retry_reloads_the_calendar', async () => {
    await open();
    calendarRequest().flush(
      { code: 'server_error', message: 'Erreur' },
      { status: 500, statusText: 'Error' },
    );
    backend.match((req) => req.url === '/api/agenda/availability');
    await done();
    expect(query(root, '[data-testid="calendar-error"]').textContent).toContain(text.loadError);

    query<HTMLButtonElement>(root, '[data-testid="retry"]').click();
    await done();
    await answer();
    expect(root.querySelector('[data-testid="calendar-error"]')).toBeNull();
  });

  it('test_d48_range_refused_by_the_api_shows_its_message', async () => {
    await open();
    const message = 'La période demandée dépasse 42 jours.';
    calendarRequest().flush(
      { code: 'range_too_large', message, fields: {} },
      { status: 400, statusText: 'Bad Request' },
    );
    backend.match((req) => req.url === '/api/agenda/availability');
    await done();
    expect(query(root, '[data-testid="calendar-error"]').textContent).toContain(message);
  });

  it('test_ef25_empty_period_offers_to_book', async () => {
    await open();
    await answer([]);
    expect(query(root, '[data-testid="calendar-empty"]').textContent).toContain(text.emptyTitle);

    query<HTMLButtonElement>(root, '[data-testid="calendar-empty-action"]').click();
    await done();
    expect(root.querySelector('[data-testid="appointment-form"]')).not.toBeNull();
    expect(query<HTMLInputElement>(root, '[formcontrolname="date"]').value).toBe('2025-07-14');
  });

  it('test_ef26_a_click_in_the_grid_opens_nothing_booking_is_new_appointment', async () => {
    await open();
    await answer();
    // No click-to-create: the grid has no slot output, booking starts from the button.
    expect('slotSelect' in calendar()).toBe(false);
    const lane = query(root, 'td.fc-timegrid-slot-lane');
    lane.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    lane.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    lane.click();
    await done();
    expect(document.body.querySelector('[data-testid="appointment-form"]')).toBeNull();

    query<HTMLButtonElement>(root, '[data-testid="new"]').click();
    await done();
    expect(query<HTMLInputElement>(document.body, '[formcontrolname="date"]').value).toBe(
      '2025-07-14',
    );
    expect(query<HTMLSelectElement>(document.body, '[formcontrolname="doctor"]').value).toBe(
      DOCTOR_ID,
    );
  });

  it('test_ef25_grid_starts_at_the_opening_hour_not_at_07_00', async () => {
    await open();
    // Open 09:00–18:00 in Casablanca; the appointment at 09:00 is inside.
    await answer();
    expect(calendar().hours()).toEqual({ min: '09:00:00', max: '18:00:00' });
  });

  it('test_ef28_drag_patches_the_start_and_offers_undo_for_5_s', async () => {
    await open();
    await answer();
    const undoable = vi.spyOn(notifications, 'undoable');
    const change = move();
    await drag(change);

    const request = backend.expectOne({ method: 'PATCH', url: '/api/appointments/a-1' });
    expect(request.request.body).toEqual({
      start: '2025-07-14T09:00:00.000Z',
      duration: 20,
      version: 1,
    });
    request.flush(
      anAppointment({ start: '2025-07-14T09:00:00Z', end: '2025-07-14T09:20:00Z', version: 2 }),
    );
    await done();

    expect(change.revert).not.toHaveBeenCalled();
    expect(undoable).toHaveBeenCalledWith(
      'Rendez-vous de Youssef Amrani déplacé au 14/07 à 10:00.',
      expect.any(Function),
    );
    expect(calendar().items()[0].start).toBe('2025-07-14T09:00:00Z');
  });

  it('test_ef28_resize_patches_the_duration', async () => {
    await open();
    await answer();
    const undoable = vi.spyOn(notifications, 'undoable');
    await drag(move({ kind: 'resize', start: '2025-07-14T08:00:00Z', minutes: 40 }));

    const request = backend.expectOne({ method: 'PATCH', url: '/api/appointments/a-1' });
    expect(request.request.body).toEqual({
      start: '2025-07-14T08:00:00Z',
      duration: 40,
      version: 1,
    });
    request.flush(anAppointment({ end: '2025-07-14T08:40:00Z', duration: 40, version: 2 }));
    await done();
    expect(undoable).toHaveBeenCalledWith(text.resized('Youssef Amrani', 40), expect.any(Function));
  });

  it('test_ef28_undo_patches_back_with_the_new_version', async () => {
    await open();
    await answer();
    const undoable = vi.spyOn(notifications, 'undoable');
    const success = vi.spyOn(notifications, 'success');
    await drag(move());
    backend
      .expectOne({ method: 'PATCH', url: '/api/appointments/a-1' })
      .flush(
        anAppointment({ start: '2025-07-14T09:00:00Z', end: '2025-07-14T09:20:00Z', version: 2 }),
      );
    await done();

    (undoable.mock.calls[0][1] as () => void)();
    await done();
    const back = backend.expectOne({ method: 'PATCH', url: '/api/appointments/a-1' });
    expect(back.request.body).toEqual({ start: '2025-07-14T08:00:00Z', duration: 20, version: 2 });
    back.flush(anAppointment({ version: 3 }));
    await done();
    expect(success).toHaveBeenCalledWith(text.undone('Youssef Amrani'));
    expect(calendar().items()[0].start).toBe('2025-07-14T08:00:00Z');
  });

  it('test_ef28_undo_failure_is_reported_and_reloads', async () => {
    await open();
    await answer();
    const undoable = vi.spyOn(notifications, 'undoable');
    const error = vi.spyOn(notifications, 'error');
    await drag(move());
    backend
      .expectOne({ method: 'PATCH', url: '/api/appointments/a-1' })
      .flush(
        anAppointment({ start: '2025-07-14T09:00:00Z', end: '2025-07-14T09:20:00Z', version: 2 }),
      );
    await done();

    (undoable.mock.calls[0][1] as () => void)();
    await done();
    backend
      .expectOne({ method: 'PATCH', url: '/api/appointments/a-1' })
      .flush(CONFLICT_BODY, { status: 409, statusText: 'Conflict' });
    await done();
    expect(error).toHaveBeenCalledWith(text.undoFailed('Youssef Amrani', CONFLICT_BODY.message));
    await answer();
  });

  it('test_ef27_conflict_on_move_reverts_and_proposes_the_three_next_slots', async () => {
    await open();
    await answer();
    const undoable = vi.spyOn(notifications, 'undoable');
    const change = move();
    await drag(change);
    backend
      .expectOne({ method: 'PATCH', url: '/api/appointments/a-1' })
      .flush(CONFLICT_BODY, { status: 409, statusText: 'Conflict' });
    await done();

    expect(change.revert).toHaveBeenCalledOnce();
    expect(query(root, '[data-testid="conflict-message"]').textContent).toContain(
      CONFLICT_BODY.message,
    );
    const slots = [...root.querySelectorAll<HTMLButtonElement>('[data-testid="suggestion"]')];
    expect(slots.map((button) => button.textContent?.trim())).toEqual([
      text.conflict.moveTo('14/07/2025 à 09:20'),
      text.conflict.moveTo('14/07/2025 à 09:40'),
      text.conflict.moveTo('14/07/2025 à 10:00'),
    ]);

    slots[0].click();
    await done();
    const request = backend.expectOne({ method: 'PATCH', url: '/api/appointments/a-1' });
    expect(request.request.body).toEqual({
      start: '2025-07-14T08:20:00Z',
      duration: 20,
      version: 1,
    });
    request.flush(
      anAppointment({ start: '2025-07-14T08:20:00Z', end: '2025-07-14T08:40:00Z', version: 2 }),
    );
    await done();
    expect(root.querySelector('[data-testid="conflict-message"]')).toBeNull();
    expect(undoable).toHaveBeenCalledWith(
      'Rendez-vous de Youssef Amrani déplacé au 14/07 à 09:20.',
      expect.any(Function),
    );
  });

  it('test_rg26_stale_version_on_move_reverts_and_reloads', async () => {
    await open();
    await answer();
    const error = vi.spyOn(notifications, 'error');
    const change = move();
    await drag(change);
    backend
      .expectOne({ method: 'PATCH', url: '/api/appointments/a-1' })
      .flush(
        { code: 'stale_version', message: 'Modifié par Salma Idrissi à 10:42.', fields: {} },
        { status: 409, statusText: 'Conflict' },
      );
    await done();

    expect(change.revert).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledWith(text.staleReloaded('Modifié par Salma Idrissi à 10:42.'));
    await answer();
  });

  it('test_d08_doctor_cannot_drag_another_doctors_appointment', async () => {
    await open('MEDECIN', 'mode=week&date=2025-07-14&doctor=all', DOCTOR_ID);
    calendarRequest().flush([
      anAppointment(),
      anAppointment({ id: 'a-2', doctor: OTHER_DOCTOR_ID, doctor_name: 'Nadia Tazi' }),
    ]);
    backend
      .match((req) => req.url === '/api/agenda/availability')
      .forEach((req) => req.flush({ days: [OPEN_DAY] }));
    await done();

    expect(
      calendar()
        .items()
        .map((item) => [item.id, item.editable]),
    ).toEqual([
      ['a-1', true],
      ['a-2', false],
    ]);
    expect(root.querySelector('[data-testid="new"]')).not.toBeNull();
  });

  it('test_d10_responsable_reads_only', async () => {
    await open('RESPONSABLE');
    await answer();

    expect(root.querySelector('[data-testid="new"]')).toBeNull();
    expect(
      calendar()
        .items()
        .every((item) => !item.editable),
    ).toBe(true);
    expect(query(root, '[data-testid="agenda-hint"]').textContent).toContain(text.readOnly);
  });

  it('test_s9_4_unsaved_booking_form_blocks_leaving_the_page', async () => {
    await open();
    await answer();
    query<HTMLButtonElement>(root, '[data-testid="new"]').click();
    await done();
    const reason = query<HTMLInputElement>(root, '[formcontrolname="reason"]');
    reason.value = 'Douleur';
    reason.dispatchEvent(new Event('input'));
    await done();

    // The guard holds the navigation: wait without whenStable (it would wait for it).
    const leaving = TestBed.inject(Router).navigateByUrl('/ailleurs');
    await settle();
    harness.detectChanges();
    expect(root.textContent).toContain(text.form.leaveHeading);
    query<HTMLButtonElement>(root, '[data-testid="leave-stay"]').click();
    expect(await leaving).toBe(false);
    expect(TestBed.inject(Router).url).toContain('/agenda');
  });

  describe('no-show forecast (EF-74, D-65, §9.4)', () => {
    function forecastRequest(): TestRequest {
      return backend.expectOne((req) => req.url === FORECAST_URL);
    }

    function risks(): HTMLElement[] {
      return [...root.querySelectorAll<HTMLElement>('[data-testid="calendar-day-risk"]')];
    }

    const BOOKED = [
      anAppointment({ id: 'a-1', status: 'scheduled' }),
      anAppointment({
        id: 'a-2',
        status: 'confirmed',
        start: '2025-07-14T09:00:00Z',
        end: '2025-07-14T09:20:00Z',
      }),
      anAppointment({
        id: 'a-3',
        status: 'arrived',
        start: '2025-07-14T10:00:00Z',
        end: '2025-07-14T10:20:00Z',
      }),
    ];

    it('test_ef74_secretary_sees_each_level_with_its_tooltip_on_planned_and_confirmed', async () => {
      await open();
      await answer(BOOKED);
      const request = forecastRequest();
      expect(request.request.params.get('start')).toBe(WEEK.start);
      expect(request.request.params.get('end')).toBe(WEEK.end);
      expect(request.request.params.get('doctor')).toBe(DOCTOR_ID);
      request.flush(
        aForecast([
          aForecastItem({ appointment: 'a-1', level: 'élevé' }),
          aForecastItem({ appointment: 'a-2', level: 'moyen', factors: [] }),
        ]),
      );
      await done();

      // Only the Planifié and the Confirmé appointments get a badge; never the Arrivé one.
      const badges = [...root.querySelectorAll<HTMLElement>('[data-testid="risk-badge"]')];
      expect(badges.map((badge) => badge.textContent?.trim())).toEqual([
        'Prévision : risque d’absence élevé',
        'Prévision : risque d’absence moyen',
      ]);
      const tooltips = [...root.querySelectorAll<HTMLElement>('[data-testid="risk-tooltip"]')];
      expect(tooltips[0].textContent).toContain(FACTORS[0]);
      expect(tooltips[0].textContent).toContain(fr.riskBadge.actions.élevé);
      expect(tooltips[1].textContent).toContain(fr.riskBadge.actions.moyen);
      expect(tooltips[1].textContent).toContain(fr.riskBadge.disclaimer);
      // The sentence is part of the item's label; the badge sits beside the item's button.
      const item = calendar()
        .items()
        .find((row) => row.id === 'a-1');
      expect(item?.label).toContain('Prévision : risque d’absence élevé.');
      for (const risk of risks()) {
        expect(risk.closest('button')).toBeNull();
      }
      expect(query(root, '[data-testid="forecast-hint"]').textContent).toContain(fr.noshow.hint);
      // A forecast only: nothing was sent to change an appointment.
      backend.expectNone((req) => req.method !== 'GET');
    });

    it('test_s9_4_forecast_loading_shows_a_skeleton_and_its_text', async () => {
      await open();
      await answer(BOOKED);
      const request = forecastRequest();
      expect(risks()).toHaveLength(2);
      expect(root.querySelectorAll('[data-testid="risk-badge-pending"]')).toHaveLength(2);
      expect(query(root, '[data-testid="forecast-loading"]').textContent).toContain(
        fr.noshow.loading,
      );
      request.flush(aForecast([aForecastItem({ appointment: 'a-1', level: 'faible' })]));
      await done();
      expect(root.querySelector('[data-testid="risk-badge-pending"]')).toBeNull();
      expect(root.querySelector('[data-testid="forecast-loading"]')).toBeNull();
    });

    it('test_ef74_without_model_says_prevision_indisponible_without_error_toast', async () => {
      await open();
      const error = vi.spyOn(notifications, 'error');
      await answer(BOOKED);
      forecastRequest().flush(UNAVAILABLE);
      await done();
      const line = query(root, '[data-testid="forecast-unavailable"]');
      expect(line.textContent?.trim()).toBe('Prévision indisponible : aucun modèle entraîné.');
      expect(line.getAttribute('role')).toBeNull();
      expect(root.querySelector('[data-testid="risk-badge"]')).toBeNull();
      expect(error).not.toHaveBeenCalled();
      // The calendar itself is untouched.
      expect(calendar().items()).toHaveLength(3);
    });

    it('test_s9_4_forecast_error_offers_reessayer', async () => {
      await open();
      await answer(BOOKED);
      forecastRequest().flush(SERVER_ERROR, FAILED);
      await done();
      expect(query(root, '[data-testid="forecast-error"]').textContent).toContain(fr.noshow.error);
      expect(calendar().items()).toHaveLength(3);

      query<HTMLButtonElement>(root, '[data-testid="forecast-retry"]').click();
      await done();
      forecastRequest().flush(aForecast([aForecastItem({ appointment: 'a-1' })]));
      await done();
      expect(root.querySelector('[data-testid="forecast-error"]')).toBeNull();
      expect(root.querySelectorAll('[data-testid="risk-badge"]')).toHaveLength(1);
    });

    it('test_s9_4_empty_period_asks_no_forecast', async () => {
      await open();
      await answer([]);
      backend.expectNone((req) => req.url === FORECAST_URL);
      expect(root.querySelector('mc-forecast-status')?.textContent?.trim()).toBe('');
    });

    it('test_ef74_only_done_or_arrived_appointments_ask_no_forecast', async () => {
      await open();
      await answer([anAppointment({ status: 'done' })]);
      backend.expectNone((req) => req.url === FORECAST_URL);
    });

    it('test_ef74_doctor_gets_the_forecast_of_their_agenda', async () => {
      await open('MEDECIN', 'mode=week&date=2025-07-14', DOCTOR_ID);
      await answer(BOOKED);
      expect(forecastRequest().request.params.get('doctor')).toBe(DOCTOR_ID);
    });

    it('test_d65_responsable_gets_no_forecast_nor_badge', async () => {
      await open('RESPONSABLE');
      await answer(BOOKED);
      backend.expectNone((req) => req.url === FORECAST_URL);
      expect(root.querySelector('[data-testid="calendar-day-risk"]')).toBeNull();
      expect(calendar().items()[0].label).not.toContain('Prévision');
    });

    describe('risk filter (D-68)', () => {
      function chip(value: string): HTMLButtonElement {
        return query<HTMLButtonElement>(
          root,
          `[data-testid="risk-filter"] [data-testid="filter-chip"][data-value="${value}"]`,
        );
      }

      function pressed(): string[] {
        return [...root.querySelectorAll<HTMLElement>('[data-testid="filter-chip"]')]
          .filter((button) => button.getAttribute('aria-pressed') === 'true')
          .map((button) => button.textContent?.trim() ?? '');
      }

      it('test_ef74_risk_chips_filter_through_the_api_and_stay_in_the_url', async () => {
        await open();
        const first = calendarRequest();
        expect(first.request.params.has('risk')).toBe(false);
        first.flush(BOOKED);
        backend
          .expectOne((req) => req.url === '/api/agenda/availability')
          .flush({ days: [OPEN_DAY] });
        await done();
        forecastRequest().flush(aForecast([aForecastItem({ appointment: 'a-1' })]));
        await done();
        const group = query(root, '[data-testid="risk-filter"] [role="group"]');
        expect(group.getAttribute('aria-label')).toBe('Risque');
        expect(
          [...group.querySelectorAll('button')].map((button) => button.textContent?.trim()),
        ).toEqual(['Tous', 'Élevé', 'Moyen', 'Faible']);
        expect(pressed()).toEqual(['Tous']);

        chip('high').click();
        await done();
        expect(TestBed.inject(Router).url).toContain('risk=high');
        expect(pressed()).toEqual(['Élevé']);
        const filtered = calendarRequest();
        expect(filtered.request.params.get('risk')).toBe('high');
        expect(filtered.request.params.get('doctor')).toBe(DOCTOR_ID);
        filtered.flush([BOOKED[0]]);
        backend
          .expectOne((req) => req.url === '/api/agenda/availability')
          .flush({ days: [OPEN_DAY] });
        await done();
        expect(
          calendar()
            .items()
            .map((item) => item.id),
        ).toEqual(['a-1']);

        chip('').click();
        await done();
        expect(TestBed.inject(Router).url).not.toContain('risk=');
        expect(calendarRequest().request.params.has('risk')).toBe(false);
        backend.expectOne((req) => req.url === '/api/agenda/availability');
      });

      it('test_ef74_risk_of_the_url_is_applied_and_an_empty_level_says_so', async () => {
        await open(
          'MEDECIN',
          `mode=week&date=2025-07-14&doctor=${DOCTOR_ID}&risk=medium`,
          DOCTOR_ID,
        );
        const request = calendarRequest();
        expect(request.request.params.get('risk')).toBe('medium');
        request.flush([]);
        backend
          .expectOne((req) => req.url === '/api/agenda/availability')
          .flush({ days: [OPEN_DAY] });
        await done();
        expect(pressed()).toEqual(['Moyen']);
        expect(query(root, '[data-testid="calendar-empty"]').textContent).toContain(
          text.riskFilter.empty,
        );
        expect(query(root, '[data-testid="calendar-day-panel"]').textContent).toContain(
          text.riskFilter.dayEmpty,
        );
      });

      function disabled(): boolean[] {
        return ['', 'high', 'medium', 'low'].map((value) => chip(value).disabled);
      }
      const ONLY_TOUS = [false, true, true, true];

      it('test_ef74_without_model_only_tous_stays_available_on_every_period', async () => {
        await open();
        await answer(BOOKED);
        forecastRequest().flush(UNAVAILABLE);
        await done();
        expect(disabled()).toEqual(ONLY_TOUS);

        // Another period: still so while its forecast loads, and with nothing to forecast.
        calendar().rangeChange.emit({
          mode: 'week',
          date: '2025-07-21',
          start: '2025-07-21',
          end: '2025-07-27',
        });
        await done();
        await answer([anAppointment({ status: 'done' })]);
        expect(disabled()).toEqual(ONLY_TOUS);
      });

      it('test_ef74_risk_url_without_model_says_why_and_leaves_only_tous', async () => {
        await open('SECRETAIRE', `mode=week&date=2025-07-14&doctor=${DOCTOR_ID}&risk=high`);
        calendarRequest().flush(
          { code: 'forecast_unavailable', message: fr.noshow.unavailable, fields: {} },
          { status: 400, statusText: 'Bad Request' },
        );
        backend.match((req) => req.url === '/api/agenda/availability');
        await done();
        expect(query(root, '[data-testid="calendar-error"]').textContent).toContain(
          fr.noshow.unavailable,
        );
        expect(disabled()).toEqual(ONLY_TOUS);

        // « Tous » brings the agenda back; a model published since frees the chips.
        chip('').click();
        await done();
        await answer(BOOKED);
        expect(root.querySelector('[data-testid="calendar-error"]')).toBeNull();
        expect(disabled()).toEqual(ONLY_TOUS);
        forecastRequest().flush(aForecast([aForecastItem({ appointment: 'a-1' })]));
        await done();
        expect(disabled()).toEqual([false, false, false, false]);
      });

      it('test_d65_responsable_has_no_risk_chips_and_a_shared_url_is_not_filtered', async () => {
        await open('RESPONSABLE', `mode=week&date=2025-07-14&doctor=${DOCTOR_ID}&risk=high`);
        const request = calendarRequest();
        expect(request.request.params.has('risk')).toBe(false);
        request.flush(BOOKED);
        backend
          .expectOne((req) => req.url === '/api/agenda/availability')
          .flush({ days: [OPEN_DAY] });
        await done();
        expect(root.querySelector('[data-testid="risk-filter"]')).toBeNull();
      });
    });
  });
});
