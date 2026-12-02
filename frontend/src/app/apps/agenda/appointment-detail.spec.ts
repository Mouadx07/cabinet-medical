import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { AppointmentDetail } from '../../core/api/models/appointment-detail';
import { settle } from '../../core/auth/testing/auth-fakes';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { query } from '../../testing/dom';
import { AgendaRights } from './agenda.model';
import { AppointmentDetailDialog } from './appointment-detail';
import { CONFLICT_BODY, DOCTOR_ID, aDetail } from './testing/agenda-fixtures';

const text = fr.pages.agenda.detail;
const SECRETARY: AgendaRights = { manage: true, ownDoctorId: null };
const URL = '/api/appointments/a-1';

@Component({
  imports: [AppointmentDetailDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-appointment-detail
      [appointmentId]="'a-1'"
      [rights]="rights()"
      (changed)="changes = changes + 1"
      (closed)="closes = closes + 1"
    />
  `,
})
class Host {
  readonly rights = signal<AgendaRights>(SECRETARY);
  changes = 0;
  closes = 0;
}

describe('AppointmentDetailDialog (EF-29, EF-30, RG-13, D-10)', () => {
  let backend: HttpTestingController;
  let fixture: ComponentFixture<Host>;
  let root: HTMLElement;
  let success: ReturnType<typeof vi.spyOn>;

  async function done(): Promise<void> {
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function open(
    detail: AppointmentDetail = aDetail(),
    rights: AgendaRights = SECRETARY,
  ): Promise<void> {
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...shellProviders()] });
    backend = TestBed.inject(HttpTestingController);
    await signIn('SECRETAIRE');
    success = vi.spyOn(TestBed.inject(NotificationService), 'success');
    fixture = TestBed.createComponent(Host);
    fixture.componentInstance.rights.set(rights);
    root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    await done();
    backend.expectOne({ method: 'GET', url: URL }).flush(detail);
    await done();
  }

  const lines = () =>
    [...root.querySelectorAll('[data-testid="history-line"]')].map((li) =>
      li.textContent?.replace(/\s+/g, ' ').trim(),
    );

  afterEach(() => backend.verify());

  it('test_ef30_history_shows_each_status_change_with_author_and_time_and_the_creation_line', async () => {
    await open(
      aDetail({
        history: [
          {
            from_status: '',
            to_status: 'scheduled',
            changed_at: '2025-07-01T09:00:00Z',
            changed_by: 'u-1',
            changed_by_name: 'Salma Idrissi',
          },
          {
            from_status: 'scheduled',
            to_status: 'confirmed',
            changed_at: '2025-07-02T09:42:00Z',
            changed_by: null,
            changed_by_name: null,
          },
        ] as unknown as AppointmentDetail['history'],
      }),
    );

    expect(query(root, '[data-testid="detail-patient"]').textContent).toContain('Youssef Amrani');
    expect(query(root, '[data-testid="detail-when"]').textContent).toContain(
      '14/07/2025, de 09:00 à 09:20 (20 min)',
    );
    expect(lines()).toEqual([
      'Rendez-vous pris · Planifié par Salma Idrissi, le 01/07/2025 à 10:00',
      'Planifié → Confirmé par le système, le 02/07/2025 à 10:42',
    ]);
  });

  it('test_ef29_cancel_requires_a_reason_and_sends_reason_and_version', async () => {
    await open(aDetail({ version: 4 }));
    query<HTMLButtonElement>(root, '[data-testid="detail-cancel"]').click();
    await done();

    const reason = query<HTMLTextAreaElement>(root, '[data-testid="cancel-form"] textarea');
    reason.value = '   ';
    reason.dispatchEvent(new Event('input'));
    query<HTMLButtonElement>(root, '[data-testid="cancel-submit"]').click();
    await done();
    backend.expectNone({ method: 'POST', url: `${URL}/cancel` });
    expect(reason.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(reason);

    reason.value = ' Le patient est en voyage. ';
    reason.dispatchEvent(new Event('input'));
    query<HTMLButtonElement>(root, '[data-testid="cancel-submit"]').click();
    await done();
    expect(query<HTMLButtonElement>(root, '[data-testid="cancel-submit"]').disabled).toBe(true);
    const request = backend.expectOne({ method: 'POST', url: `${URL}/cancel` });
    expect(request.request.body).toEqual({ reason: 'Le patient est en voyage.', version: 4 });
    request.flush({ ...aDetail(), status: 'cancelled', version: 5 });
    await done();

    expect(success).toHaveBeenCalledWith(
      'Rendez-vous de Youssef Amrani annulé : le créneau est libéré.',
    );
    expect(fixture.componentInstance.changes).toBe(1);
    expect(fixture.componentInstance.closes).toBe(1);
  });

  it('test_ef29_cancel_window_names_the_appointment', async () => {
    await open();
    query<HTMLButtonElement>(root, '[data-testid="detail-cancel"]').click();
    await done();

    expect(query(root, 'h2').textContent).toContain(
      'Annuler le rendez-vous de Youssef Amrani du 14/07/2025 à 09:00 ?',
    );
    expect(query(root, '[data-testid="cancel-body"]').textContent).toContain(text.cancelBody);
  });

  it('test_ef27_reschedule_conflict_lists_the_three_free_slots', async () => {
    await open();
    query<HTMLButtonElement>(root, '[data-testid="detail-reschedule"]').click();
    await done();
    query<HTMLButtonElement>(root, '[data-testid="reschedule-submit"]').click();
    await done();
    backend
      .expectOne({ method: 'PATCH', url: URL })
      .flush(CONFLICT_BODY, { status: 409, statusText: 'Conflict' });
    await done();

    expect(query(root, '[data-testid="detail-banner"]').textContent).toContain(
      CONFLICT_BODY.message,
    );
    const slots = [...root.querySelectorAll('[data-testid="suggestion"]')].map((button) =>
      button.textContent?.trim(),
    );
    expect(slots).toEqual(['14/07/2025 à 09:20', '14/07/2025 à 09:40', '14/07/2025 à 10:00']);
  });

  it.each(['done', 'cancelled', 'no_show'] as const)(
    'test_rg13_no_action_on_a_%s_appointment',
    async (status) => {
      await open(aDetail({ status }));

      expect(root.querySelector('[data-testid="detail-locked"]')?.textContent).toContain(
        text.locked,
      );
      expect(root.querySelector('[data-testid="detail-cancel"]')).toBeNull();
      expect(root.querySelector('[data-testid="detail-reschedule"]')).toBeNull();
      expect(root.querySelector('[data-testid="detail-confirm"]')).toBeNull();
    },
  );

  it('test_d08_doctor_sees_no_action_on_another_doctors_appointment', async () => {
    await open(aDetail({ doctor: 'other' }), { manage: true, ownDoctorId: DOCTOR_ID });

    expect(root.querySelector('[data-testid="detail-cancel"]')).toBeNull();
    expect(root.querySelector('[data-testid="detail-confirm"]')).toBeNull();
  });

  it('test_d10_renders_without_the_optional_fields', async () => {
    const bare = { ...aDetail({ reason: '' }) } as Partial<AppointmentDetail>;
    delete bare.history;
    await open(bare as AppointmentDetail, { manage: false, ownDoctorId: null });

    expect(root.querySelector('[data-testid="detail-reason"]')).toBeNull();
    expect(root.textContent).toContain(text.historyEmpty);
    expect(root.querySelector('[data-testid="detail-confirm"]')).toBeNull();
  });

  it('test_ef30_confirm_sends_the_version_and_reloads_the_history', async () => {
    await open(aDetail({ version: 2, history: [] }));
    query<HTMLButtonElement>(root, '[data-testid="detail-confirm"]').click();
    await done();
    const request = backend.expectOne({ method: 'POST', url: `${URL}/confirm` });
    expect(request.request.body).toEqual({ version: 2 });
    request.flush({ ...aDetail(), status: 'confirmed', version: 3 });
    await done();
    backend
      .expectOne({ method: 'GET', url: URL })
      .flush(aDetail({ status: 'confirmed', version: 3 }));
    await done();

    expect(success).toHaveBeenCalledWith('Rendez-vous de Youssef Amrani confirmé.');
    expect(lines()).toHaveLength(1);
    expect(root.querySelector('[data-testid="detail-confirm"]')).toBeNull();
  });

  it('test_rg26_stale_version_reloads_the_current_state', async () => {
    await open();
    query<HTMLButtonElement>(root, '[data-testid="detail-confirm"]').click();
    await done();
    backend
      .expectOne({ method: 'POST', url: `${URL}/confirm` })
      .flush(
        { code: 'stale_version', message: 'Modifié par Salma Idrissi à 10:42.', fields: {} },
        { status: 409, statusText: 'Conflict' },
      );
    await done();

    backend
      .expectOne({ method: 'GET', url: URL })
      .flush(aDetail({ status: 'confirmed', version: 2 }));
    await done();
    expect(fixture.componentInstance.changes).toBe(1);
    expect(root.textContent).toContain('Modifié par Salma Idrissi à 10:42.');
  });

  it('test_s9_4_focus_moves_into_the_detail_once_loaded_and_escape_closes_it', async () => {
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    await open();

    const close = query<HTMLButtonElement>(root, '[data-testid="detail-close"]');
    expect(document.activeElement).toBe(close);
    close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(fixture.componentInstance.closes).toBe(1);
    outside.remove();
  });

  it('test_s9_4_error_state_retry_reloads_the_appointment', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...shellProviders()] });
    backend = TestBed.inject(HttpTestingController);
    await signIn('SECRETAIRE');
    fixture = TestBed.createComponent(Host);
    root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    await done();
    backend
      .expectOne(URL)
      .flush({ code: 'server_error', message: 'Erreur' }, { status: 500, statusText: 'Error' });
    await done();

    query<HTMLButtonElement>(root, '[data-testid="detail-retry"]').click();
    await done();
    backend.expectOne(URL).flush(aDetail());
    await done();
    expect(query(root, '[data-testid="detail-patient"]').textContent).toContain('Youssef Amrani');
  });
});
