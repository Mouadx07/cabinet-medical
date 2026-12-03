import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { settle } from '../../core/auth/testing/auth-fakes';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { query } from '../../testing/dom';
import { ConsultationStartPage } from './consultation-start.page';
import { CONSULTATION_ID, PATIENT_ID, aConsultation } from './testing/consultation-fixtures';

const text = fr.pages.consultations.start;
const APPOINTMENT_ID = '77777777-7777-4777-8777-777777777777';

describe('ConsultationStartPage (EF-33, RG-14)', () => {
  let backend: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;
  let fixture: ComponentFixture<ConsultationStartPage>;
  let root: HTMLElement;

  async function done(): Promise<void> {
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function open(params: Record<string, string>): Promise<void> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...shellProviders(),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(params) } },
        },
      ],
    });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn('MEDECIN');
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    fixture = TestBed.createComponent(ConsultationStartPage);
    root = fixture.nativeElement as HTMLElement;
    await done();
  }

  afterEach(() => backend.verify());

  const EMPTY = { count: 0, next: null, previous: null, results: [] };

  /** The lookup of the appointment's consultation (RG-14), answered empty. */
  async function noConsultationYet(): Promise<void> {
    backend
      .expectOne(
        (request) =>
          request.method === 'GET' &&
          request.url === '/api/consultations' &&
          request.params.get('appointment') === APPOINTMENT_ID,
      )
      .flush(EMPTY);
    await done();
  }

  it('test_ef33_from_the_waiting_room_creates_and_opens_the_workspace', async () => {
    await open({ 'rendez-vous': APPOINTMENT_ID });
    await noConsultationYet();
    const create = backend.expectOne({ method: 'POST', url: '/api/consultations' });
    expect(create.request.body).toEqual({ appointment: APPOINTMENT_ID });
    create.flush(aConsultation(), { status: 201, statusText: 'Created' });
    await done();
    expect(navigate).toHaveBeenCalledWith(`/apps/consultations/${CONSULTATION_ID}`, {
      replaceUrl: true,
    });
  });

  it('test_ef33_from_the_record_creates_without_appointment', async () => {
    await open({ patient: PATIENT_ID });
    const create = backend.expectOne({ method: 'POST', url: '/api/consultations' });
    expect(create.request.body).toEqual({ patient: PATIENT_ID });
    create.flush(aConsultation(), { status: 201, statusText: 'Created' });
    await done();
    expect(navigate).toHaveBeenCalledWith(`/apps/consultations/${CONSULTATION_ID}`, {
      replaceUrl: true,
    });
  });

  it('test_rg14_existing_consultation_of_the_appointment_is_opened_without_a_new_one', async () => {
    await open({ 'rendez-vous': APPOINTMENT_ID });
    backend
      .expectOne((request) => request.params.get('appointment') === APPOINTMENT_ID)
      .flush({ ...EMPTY, count: 1, results: [aConsultation({ id: 'found-id' })] });
    await done();
    expect(navigate).toHaveBeenCalledWith('/apps/consultations/found-id', { replaceUrl: true });
    backend.expectNone({ method: 'POST', url: '/api/consultations' });
  });

  it('test_rg14_conflict_on_a_race_opens_the_existing_consultation', async () => {
    await open({ 'rendez-vous': APPOINTMENT_ID });
    await noConsultationYet();
    backend.expectOne({ method: 'POST', url: '/api/consultations' }).flush(
      {
        code: 'consultation_exists',
        message: 'Une consultation existe déjà pour ce rendez-vous.',
        fields: {},
        consultation_id: 'existing-id',
      },
      { status: 409, statusText: 'Conflict' },
    );
    await done();
    expect(navigate).toHaveBeenCalledWith('/apps/consultations/existing-id', { replaceUrl: true });
  });

  it('test_ef33_refusal_is_shown_without_retry', async () => {
    await open({ 'rendez-vous': APPOINTMENT_ID });
    await noConsultationYet();
    const message = 'Ce rendez-vous n’est pas « En consultation ».';
    backend
      .expectOne({ method: 'POST', url: '/api/consultations' })
      .flush(
        { code: 'appointment_not_in_consultation', message, fields: {} },
        { status: 409, statusText: 'Conflict' },
      );
    await done();
    expect(query(root, '[data-testid="start-error-message"]').textContent).toContain(message);
    expect(root.querySelector('[data-testid="retry"]')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('test_ef33_server_error_offers_retry', async () => {
    await open({ patient: PATIENT_ID });
    backend
      .expectOne('/api/consultations')
      .flush({ code: 'server_error', message: 'Erreur' }, { status: 500, statusText: 'Error' });
    await done();
    query<HTMLButtonElement>(root, '[data-testid="retry"]').click();
    await done();
    backend.expectOne('/api/consultations').flush(aConsultation());
    await done();
    expect(navigate).toHaveBeenCalledWith(`/apps/consultations/${CONSULTATION_ID}`, {
      replaceUrl: true,
    });
  });

  it('test_ef33_without_patient_nor_appointment_nothing_is_sent', async () => {
    await open({});
    expect(query(root, '[data-testid="start-error-message"]').textContent).toContain(text.missing);
    backend.expectNone('/api/consultations');
  });
});
