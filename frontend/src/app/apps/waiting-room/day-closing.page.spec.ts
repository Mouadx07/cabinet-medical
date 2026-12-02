import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { Appointment } from '../../core/api/models/appointment';
import { RoleEnum } from '../../core/api/models/role-enum';
import { settle } from '../../core/auth/testing/auth-fakes';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { buttonByText, query } from '../../testing/dom';
import { DOCTOR_ID, anAppointment } from '../agenda/testing/agenda-fixtures';
import { DayClosingPage } from './day-closing.page';

const text = fr.pages.waitingRoom.dayClosing;
/** 18:00 in Casablanca (UTC+1 in July 2025). */
const NOW = new Date('2025-07-14T17:00:00Z');
const FAILED = { status: 500, statusText: 'Error' };

const STARTED_1 = anAppointment({ id: 'a-1', status: 'confirmed', start: '2025-07-14T15:00:00Z' });
const STARTED_2 = anAppointment({
  id: 'a-2',
  status: 'confirmed',
  start: '2025-07-14T16:00:00Z',
  version: 4,
  patient: { id: 'p-2', file_number: 'P-2026-00020', first_name: 'Sarah', last_name: 'Bénali' },
});
const LATER = anAppointment({
  id: 'a-3',
  status: 'confirmed',
  start: '2025-07-14T17:30:00Z',
  patient: { id: 'p-3', file_number: 'P-2026-00030', first_name: 'Omar', last_name: 'Idrissi' },
});

describe('DayClosingPage (EF-32, RG-12, RG-26, D-47, §9.4)', () => {
  let backend: HttpTestingController;
  let harness: RouterTestingHarness;
  let root: HTMLElement;
  let notifications: NotificationService;

  async function done(): Promise<void> {
    await settle();
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  function listRequest(): TestRequest {
    return backend.expectOne((req) => req.url === '/api/appointments/day-closing');
  }

  async function open(rows: Appointment[], role: RoleEnum = 'SECRETAIRE'): Promise<TestRequest> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'cloture', component: DayClosingPage }]),
        ...shellProviders(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    await signIn(role, role === 'MEDECIN' ? { id: DOCTOR_ID } : {});
    notifications = TestBed.inject(NotificationService);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/cloture', DayClosingPage);
    root = harness.routeNativeElement as HTMLElement;
    await done();
    const request = listRequest();
    request.flush(rows);
    await done();
    return request;
  }

  function closingList(): HTMLElement {
    return query(root, '[data-testid="closing-list"]');
  }

  async function selectAllAndMarkAbsent(): Promise<void> {
    query<HTMLInputElement>(closingList(), 'thead input[type="checkbox"]').click();
    await done();
    query(root, '[data-testid="bulk-action"]').click();
    await done();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now: NOW });
  });

  afterEach(() => {
    backend.verify();
    vi.useRealTimers();
  });

  it('test_ef32_lists_confirmed_and_posts_items_with_versions', async () => {
    await open([STARTED_1, STARTED_2]);
    expect(closingList().textContent).toContain('Youssef Amrani');
    expect(closingList().textContent).toContain('Sarah Bénali');

    await selectAllAndMarkAbsent();
    const dialog = query(document.body, '[role="alertdialog"]');
    expect(dialog.textContent).toContain(text.confirmHeading(2));
    expect(query(dialog, '[data-testid="confirm-names"]').textContent).toContain('Sarah Bénali');

    const success = vi.spyOn(notifications, 'success');
    query(dialog, '[data-testid="confirm-absent"]').click();
    await done();
    const post = backend.expectOne(
      (req) => req.url === '/api/appointments/day-closing' && req.method === 'POST',
    );
    expect(post.request.body).toEqual({
      items: [
        { id: 'a-1', version: 1 },
        { id: 'a-2', version: 4 },
      ],
    });
    post.flush([]);
    await done();
    expect(success).toHaveBeenCalledWith(text.done(2));
    listRequest().flush([]);
    await done();
    expect(root.textContent).toContain(text.emptyTitle);
  });

  it('test_rg12_rows_not_started_not_selectable', async () => {
    await open([STARTED_1, LATER]);
    expect(closingList().textContent).not.toContain('Omar Idrissi');
    const notStarted = query(root, '[data-testid="not-started"]');
    expect(notStarted.textContent).toContain('Omar Idrissi');
    expect(notStarted.textContent).toContain(text.notStartedBody);
    expect(notStarted.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it('test_rg12_row_becomes_selectable_once_started', async () => {
    await open([STARTED_1, LATER]);
    // LATER starts at 17:30Z; the list follows the clock without a reload.
    vi.advanceTimersByTime(30 * 60_000);
    await done();
    expect(closingList().textContent).toContain('Omar Idrissi');
    expect(root.querySelector('[data-testid="not-started"]')).toBeNull();
  });

  it('test_ef32_doctor_closes_own_day_by_default', async () => {
    const request = await open([], 'MEDECIN');
    expect(request.request.params.get('doctor')).toBe(DOCTOR_ID);
  });

  it('test_rg26_conflict_toasts_and_reloads', async () => {
    await open([STARTED_1]);
    await selectAllAndMarkAbsent();
    const error = vi.spyOn(notifications, 'error');
    query(document.body, '[data-testid="confirm-absent"]').click();
    await done();
    backend
      .expectOne((req) => req.method === 'POST')
      .flush(
        { code: 'stale_version', message: 'Modifié par Salma Idrissi à 17:42.', fields: {} },
        { status: 409, statusText: 'Conflict' },
      );
    await done();
    expect(error).toHaveBeenCalledWith(text.conflict);
    expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
    listRequest().flush([STARTED_1]);
    await done();
  });

  it('test_s9_4_confirmation_can_be_cancelled', async () => {
    await open([STARTED_1]);
    await selectAllAndMarkAbsent();
    buttonByText(document.body, text.cancel).click();
    await done();
    expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
    backend.expectNone((req) => req.method === 'POST');
  });

  it('test_s9_4_empty_state_leads_back_to_the_board', async () => {
    await open([]);
    expect(root.textContent).toContain(text.emptyTitle);
    expect(query(root, '[data-testid="empty-action"]').getAttribute('href')).toBe(
      '/apps/waiting-room',
    );
  });

  it('test_s9_4_load_error_then_retry', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'cloture', component: DayClosingPage }]),
        ...shellProviders(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    await signIn('SECRETAIRE');
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/cloture', DayClosingPage);
    root = harness.routeNativeElement as HTMLElement;
    await done();
    listRequest().flush({ code: 'server_error', message: 'Erreur' }, FAILED);
    await done();
    expect(root.textContent).toContain(text.loadError);
    query(root, '[data-testid="retry"]').click();
    await done();
    listRequest().flush([STARTED_1]);
    await done();
    expect(closingList().textContent).toContain('Youssef Amrani');
  });
});
