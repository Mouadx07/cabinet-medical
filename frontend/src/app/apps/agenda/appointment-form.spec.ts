import { ChangeDetectionStrategy, Component } from '@angular/core';
import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl } from '@angular/forms';
import { provideRouter } from '@angular/router';

import { Appointment } from '../../core/api/models/appointment';
import { settle } from '../../core/auth/testing/auth-fakes';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { query } from '../../testing/dom';
import { aPatient } from '../patients/testing/patients-fixtures';
import { AgendaRights } from './agenda.model';
import {
  AppointmentDraft,
  AppointmentForm,
  durationValidator,
  timeValidator,
} from './appointment-form';
import {
  CONFLICT_BODY,
  DOCTORS,
  DOCTOR_ID,
  SHORT_TYPE_ID,
  TYPES,
  TYPE_ID,
  anAppointment,
} from './testing/agenda-fixtures';

const text = fr.pages.agenda.form;
const SECRETARY: AgendaRights = { manage: true, ownDoctorId: null };
const DRAFT: AppointmentDraft = {
  date: '2025-07-14',
  time: '09:00',
  minutes: null,
  doctor: DOCTOR_ID,
};
const PAGE = (results: unknown[]) => ({
  count: results.length,
  next: null,
  previous: null,
  results,
});

@Component({
  imports: [AppointmentForm],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-appointment-form
      [draft]="draft"
      [doctors]="doctors"
      [types]="types"
      [rights]="rights"
      (saved)="saved.push($event)"
      (closed)="closes = closes + 1"
    />
  `,
})
class Host {
  draft = DRAFT;
  doctors = DOCTORS;
  types = TYPES;
  rights = SECRETARY;
  readonly saved: Appointment[] = [];
  closes = 0;
}

describe('AppointmentForm (EF-26, EF-27, RG-10, D-08, §9.4)', () => {
  let backend: HttpTestingController;
  let fixture: ComponentFixture<Host>;
  let root: HTMLElement;
  let success: ReturnType<typeof vi.spyOn>;

  async function done(): Promise<void> {
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function render(setup: (host: Host) => void = () => undefined): Promise<void> {
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...shellProviders()] });
    backend = TestBed.inject(HttpTestingController);
    await signIn('SECRETAIRE');
    success = vi.spyOn(TestBed.inject(NotificationService), 'success');
    fixture = TestBed.createComponent(Host);
    setup(fixture.componentInstance);
    root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    await done();
  }

  function field<T extends HTMLInputElement | HTMLSelectElement>(name: string): T {
    return query<T>(root, `[formcontrolname="${name}"]`);
  }

  function type(name: string, value: string): void {
    const input = field(name);
    input.value = value;
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input'));
  }

  async function click(testId: string): Promise<void> {
    query<HTMLElement>(root, `[data-testid="${testId}"]`).click();
    await done();
  }

  /** Types in the patient search and answers it after the debounce. */
  async function findPatient(): Promise<void> {
    const search = query<HTMLInputElement>(root, '[data-testid="patient-search"]');
    search.value = 'amr';
    search.dispatchEvent(new Event('input'));
    await new Promise((resolve) => setTimeout(resolve, 350));
    const request = backend.expectOne((req) => req.url === '/api/patients' && req.method === 'GET');
    expect(request.request.params.get('search')).toBe('amr');
    expect(request.request.params.get('status')).toBe('active');
    request.flush(PAGE([aPatient()]));
    await done();
    await click('patient-result');
  }

  afterEach(() => backend.verify());

  it('test_ef26_books_a_searched_patient_at_the_clicked_slot', async () => {
    await render();
    await findPatient();
    expect(query(root, '[data-testid="chosen-patient"]').textContent).toContain('Youssef Amrani');
    type('type', TYPE_ID);
    type('reason', '  Contrôle tension ');
    await click('form-submit');

    const request = backend.expectOne({ method: 'POST', url: '/api/appointments' });
    expect(request.request.body).toEqual({
      patient: 'p-1',
      doctor: DOCTOR_ID,
      type: TYPE_ID,
      start: '2025-07-14T08:00:00.000Z',
      duration: 20,
      reason: 'Contrôle tension',
    });
    request.flush(anAppointment());
    await done();

    expect(success).toHaveBeenCalledWith(
      'Rendez-vous de Youssef Amrani enregistré le 14/07/2025 à 09:00.',
    );
    expect(fixture.componentInstance.saved.map((row) => row.id)).toEqual(['a-1']);
  });

  it('test_ef26_type_gives_the_default_duration_unless_the_user_typed_one', async () => {
    await render();
    type('type', SHORT_TYPE_ID);
    await done();
    expect(field<HTMLInputElement>('duration').value).toBe('10');

    type('duration', '15');
    type('type', TYPE_ID);
    await done();
    expect(field<HTMLInputElement>('duration').value).toBe('15');
  });

  it('test_ef26_swept_slot_length_is_kept', async () => {
    await render((host) => (host.draft = { ...DRAFT, minutes: 45 }));
    type('type', TYPE_ID);
    await done();
    expect(field<HTMLInputElement>('duration').value).toBe('45');
  });

  it('test_ef26_quick_create_patient_then_book', async () => {
    await render();
    await click('quick-create-toggle');
    type('last_name', 'Idrissi');
    type('first_name', 'Omar');
    type('sex', 'M');
    type('birth_date', '1975-06-02');
    type('phone', '0770189321');
    type('type', TYPE_ID);
    await click('form-submit');

    const create = backend.expectOne({ method: 'POST', url: '/api/patients' });
    expect(create.request.body).toEqual({
      last_name: 'Idrissi',
      first_name: 'Omar',
      sex: 'M',
      birth_date: '1975-06-02',
      phone: '0770189321',
    });
    create.flush(
      aPatient({
        id: 'p-9',
        last_name: 'Idrissi',
        first_name: 'Omar',
        file_number: 'P-2026-00040',
      }),
    );
    await done();
    expect(success).toHaveBeenCalledWith('Fiche de Omar Idrissi créée.');

    const book = backend.expectOne({ method: 'POST', url: '/api/appointments' });
    expect(book.request.body.patient).toBe('p-9');
    book.flush(
      anAppointment({
        patient: {
          id: 'p-9',
          file_number: 'P-2026-00040',
          first_name: 'Omar',
          last_name: 'Idrissi',
        },
      }),
    );
    await done();
    expect(fixture.componentInstance.saved).toHaveLength(1);
  });

  /** Quick create of a homonym of Youssef Amrani, refused once as a suspected duplicate. */
  async function quickCreateHomonym(): Promise<void> {
    await render();
    await click('quick-create-toggle');
    type('last_name', 'Amrani');
    type('first_name', 'Youssef');
    type('sex', 'M');
    type('birth_date', '1980-03-12');
    type('phone', '0661234567');
    type('type', TYPE_ID);
    await click('form-submit');
    backend.expectOne({ method: 'POST', url: '/api/patients' }).flush(
      {
        code: 'duplicate_suspected',
        message: 'Un dossier semblable existe.',
        fields: { duplicate_justification: ['Justification requise.'] },
        candidates: [
          {
            match: 'identity',
            patient: {
              id: 'p-1',
              file_number: 'P-2026-00012',
              last_name: 'Amrani',
              first_name: 'Youssef',
              birth_date: '1980-03-12',
              age: 45,
              status: 'active',
            },
          },
        ],
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await done();
  }

  it('test_rg05_duplicate_lists_the_close_files_and_needs_a_justification', async () => {
    await quickCreateHomonym();

    const warning = query(root, '[data-testid="duplicate"]');
    expect(warning.textContent).toContain(fr.pages.patients.duplicates.intro(1));
    expect(query(warning, '[data-testid="duplicate-candidate"]').textContent).toContain(
      'Youssef Amrani',
    );
    backend.expectNone({ method: 'POST', url: '/api/appointments' });

    // Without a justification nothing is sent; with one, the creation goes through (audited).
    await click('form-submit');
    backend.expectNone({ method: 'POST', url: '/api/patients' });
    const justification = query<HTMLTextAreaElement>(
      root,
      '[data-testid="duplicate-justification"]',
    );
    expect(justification.getAttribute('aria-invalid')).toBe('true');
    expect(root.textContent).toContain(fr.pages.patients.duplicates.justificationRequired);

    justification.value = ' Homonyme : autre date de naissance vérifiée. ';
    justification.dispatchEvent(new Event('input'));
    await click('form-submit');
    const create = backend.expectOne({ method: 'POST', url: '/api/patients' });
    expect(create.request.body.duplicate_justification).toBe(
      'Homonyme : autre date de naissance vérifiée.',
    );
    create.flush(aPatient({ id: 'p-9', birth_date: '1980-03-12' }));
    await done();
    backend.expectOne({ method: 'POST', url: '/api/appointments' }).flush(anAppointment());
    await done();
    expect(fixture.componentInstance.saved).toHaveLength(1);
  });

  it('test_rg05_duplicate_candidate_can_be_booked_instead', async () => {
    await quickCreateHomonym();
    await click('duplicate-use');

    expect(query(root, '[data-testid="chosen-patient"]').textContent).toContain('P-2026-00012');
    await click('form-submit');
    const book = backend.expectOne({ method: 'POST', url: '/api/appointments' });
    expect(book.request.body.patient).toBe('p-1');
    book.flush(anAppointment());
    await done();
    backend.expectNone({ method: 'POST', url: '/api/patients' });
  });

  it('test_ef27_conflict_shows_three_slots_and_picking_one_refills_date_and_time', async () => {
    await render();
    await findPatient();
    type('type', TYPE_ID);
    await click('form-submit');
    backend
      .expectOne({ method: 'POST', url: '/api/appointments' })
      .flush(CONFLICT_BODY, { status: 409, statusText: 'Conflict' });
    await done();

    expect(query(root, '[data-testid="form-banner"]').textContent).toContain(CONFLICT_BODY.message);
    const slots = [...root.querySelectorAll<HTMLButtonElement>('[data-testid="suggestion"]')];
    expect(slots.map((button) => button.textContent?.trim())).toEqual([
      '14/07/2025 à 09:20',
      '14/07/2025 à 09:40',
      '14/07/2025 à 10:00',
    ]);
    slots[1].click();
    await done();

    expect(field<HTMLInputElement>('date').value).toBe('2025-07-14');
    expect(field<HTMLInputElement>('time').value).toBe('09:40');
    expect(root.querySelector('[data-testid="form-banner"]')).toBeNull();
    expect(document.activeElement).toBe(query(root, '[data-testid="form-submit"]'));
  });

  it('test_ef26_required_fields_block_the_request_and_focus_the_first_error', async () => {
    await render((host) => (host.draft = { ...DRAFT, doctor: '' }));
    await click('form-submit');
    await done();

    backend.expectNone({ method: 'POST', url: '/api/appointments' });
    const search = query<HTMLInputElement>(root, '[data-testid="patient-search"]');
    expect(search.getAttribute('aria-invalid')).toBe('true');
    expect(root.textContent).toContain(text.patientRequired);
    expect(field('doctor').getAttribute('aria-invalid')).toBe('true');
    expect(field('type').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(search);
  });

  it('test_ef26_submit_is_disabled_while_the_booking_is_pending', async () => {
    await render();
    await findPatient();
    type('type', TYPE_ID);
    await click('form-submit');

    const submit = query<HTMLButtonElement>(root, '[data-testid="form-submit"]');
    expect(submit.disabled).toBe(true);
    expect(submit.getAttribute('aria-busy')).toBe('true');
    query<HTMLFormElement>(root, 'form').dispatchEvent(new Event('submit'));
    await done();
    backend.expectOne({ method: 'POST', url: '/api/appointments' }).flush(anAppointment());
    await done();
    expect(submit.disabled).toBe(false);
  });

  it('test_rg10_duration_is_5_to_120_minutes_by_steps_of_5_and_time_on_the_5_minute_grid', () => {
    const duration = (value: unknown) => durationValidator(new FormControl(value));
    const time = (value: string) => timeValidator(new FormControl(value));
    expect([5, 20, 120].map(duration)).toEqual([null, null, null]);
    expect([0, 4, 7, 125, 2.5].map((value) => duration(value) !== null)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(time('09:05')).toBeNull();
    expect(time('09:03')).not.toBeNull();
    expect(time('25:00')).not.toBeNull();
  });

  it('test_d08_doctor_books_only_on_their_own_agenda', async () => {
    await render((host) => {
      host.rights = { manage: true, ownDoctorId: DOCTOR_ID };
      host.draft = { ...DRAFT, doctor: '' };
    });
    const options = [...field<HTMLSelectElement>('doctor').options].map((option) => option.value);
    expect(options).toEqual(['', DOCTOR_ID]);
    expect(field<HTMLSelectElement>('doctor').value).toBe(DOCTOR_ID);
  });

  it('test_s9_4_dirty_form_asks_before_closing', async () => {
    await render();
    await click('form-close');
    expect(fixture.componentInstance.closes).toBe(1);

    type('reason', 'Douleur');
    await click('form-close');
    expect(root.textContent).toContain(text.leaveHeading);
    await click('leave-stay');
    expect(fixture.componentInstance.closes).toBe(1);
    expect(field<HTMLInputElement>('reason').value).toBe('Douleur');

    await click('form-close');
    await click('leave-confirm');
    expect(fixture.componentInstance.closes).toBe(2);
  });
});
