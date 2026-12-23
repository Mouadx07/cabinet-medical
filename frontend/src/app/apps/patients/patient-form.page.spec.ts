import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { RoleEnum } from '../../core/api/models/role-enum';
import { DuplicateCandidate } from '../../core/api/models/duplicate-candidate';
import { Patient } from '../../core/api/models/patient';
import { PatientCounts } from '../../core/api/models/patient-counts';
import { settle } from '../../core/auth/testing/auth-fakes';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { buttonByText, query } from '../../testing/dom';
import { formatMoney, formatTime } from '../../ui/format/format';
import { PatientFormPage } from './patient-form.page';
import { aPatient } from './testing/patients-fixtures';

const text = fr.pages.patients;
const DOCTOR_COUNTS: PatientCounts = {
  appointments: 3,
  consultations: 5,
  documents: 4,
  invoices: 2,
};

function candidate(
  match: 'cin' | 'identity',
  overrides: Partial<Patient> = {},
): DuplicateCandidate {
  const patient = aPatient(overrides);
  return {
    match,
    patient: {
      id: patient.id,
      file_number: patient.file_number,
      last_name: patient.last_name,
      first_name: patient.first_name,
      birth_date: patient.birth_date,
      age: patient.age,
      status: patient.status,
    },
  };
}

describe('PatientFormPage (EF-12 → EF-18, RG-05, RG-06, RG-26, RG-30)', () => {
  let backend: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;
  let success: ReturnType<typeof vi.spyOn>;
  let failure: ReturnType<typeof vi.spyOn>;
  let fixture: ComponentFixture<PatientFormPage>;
  let root: HTMLElement;

  async function setup(role: RoleEnum = 'SECRETAIRE'): Promise<void> {
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...shellProviders()] });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn(role);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    success = vi.spyOn(TestBed.inject(NotificationService), 'success');
    failure = vi.spyOn(TestBed.inject(NotificationService), 'error');
  }

  async function done(): Promise<void> {
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function render(id?: string): Promise<void> {
    fixture = TestBed.createComponent(PatientFormPage);
    if (id) {
      fixture.componentRef.setInput('id', id);
    }
    root = fixture.nativeElement as HTMLElement;
    await done();
  }

  /** Opens the file `patient` (GET and counts answered). */
  async function openFile(
    patient: Patient = aPatient(),
    counts: PatientCounts = { appointments: 3, invoices: 2 },
    role: RoleEnum = 'SECRETAIRE',
    record: object = EMPTY_RECORD,
  ): Promise<void> {
    await setup(role);
    await render(patient.id);
    backend.expectOne({ method: 'GET', url: `/api/patients/${patient.id}` }).flush(patient);
    await done();
    backend.expectOne({ method: 'GET', url: `/api/patients/${patient.id}/counts` }).flush(counts);
    await done();
    flushChatter();
    await done();
    flushTabs(record);
    await done();
  }

  const EMPTY_PAGE = { count: 0, next: null, previous: null, results: [] };
  const EMPTY_RECORD = {
    patient_id: 'p-1',
    antecedents: { medical: [], surgical: [], family: [], habit: [] },
    allergies: [],
    treatments: [],
  };
  const BALANCE = {
    patient: { id: 'p-1', file_number: 'P-2026-00012', first_name: 'Youssef', last_name: 'Amrani' },
    balance_due: '0.00',
    invoice_count: 0,
    total_invoiced: '0.00',
    total_paid: '0.00',
  };
  const EMPTY_VITALS = { weight: [], bmi: [], blood_pressure: [], glycemia: [] };

  /**
   * Requests of the identity bar (next appointment) and of the notebook tabs (their own
   * specs cover them), answered empty. `record` answers the doctor's medical record.
   */
  function flushTabs(record: object = EMPTY_RECORD): void {
    backend
      .match((request) => /^\/api\/(appointments|consultations)$/.test(request.url))
      .forEach((request) => request.flush(EMPTY_PAGE));
    backend
      .match((request) => /^\/api\/patients\/[^/]+\/(timeline|attachments)$/.test(request.url))
      .forEach((request) => request.flush(EMPTY_PAGE));
    backend
      .match((request) => /^\/api\/patients\/[^/]+\/vitals$/.test(request.url))
      .forEach((request) => request.flush(EMPTY_VITALS));
    backend
      .match((request) => /^\/api\/patients\/[^/]+\/record$/.test(request.url))
      .forEach((request) => request.flush(record));
    backend
      .match((request) => request.url === '/api/invoices')
      .forEach((request) => request.flush(EMPTY_PAGE));
    backend
      .match((request) => /^\/api\/billing\/patients\/[^/]+$/.test(request.url))
      .forEach((request) => request.flush(BALANCE));
  }

  /** The chatter loads its first page (its own spec covers it). */
  function flushChatter(): void {
    backend
      .match((request) => request.url.startsWith('/api/chatter/patient/'))
      .forEach((request) => request.flush({ results: [], next_cursor: null }));
  }

  function type(selector: string, value: string): void {
    const input = query<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(root, selector);
    input.value = value;
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input'));
    input.dispatchEvent(new Event('blur'));
  }

  async function click(selector: string): Promise<void> {
    query<HTMLElement>(root, selector).click();
    await done();
  }

  function fillRequired(): void {
    type('#patient-last_name', 'Idrissi');
    type('#patient-first_name', 'Omar');
    type('#patient-sex', 'M');
    type('#patient-birth_date', '1975-06-02');
    type('#patient-phone', '07 70 18 93 21');
  }

  function duplicateCheck(): TestRequest {
    return backend.expectOne({ method: 'POST', url: '/api/patients/duplicate-check' });
  }

  function createRequest(): TestRequest {
    return backend.expectOne({ method: 'POST', url: '/api/patients' });
  }

  function counterKeys(): string[] {
    return [...root.querySelectorAll<HTMLElement>('[data-counter]')].map(
      (element) => element.dataset['counter'] ?? '',
    );
  }

  afterEach(() => {
    flushChatter();
    backend.verify();
    vi.restoreAllMocks();
  });

  it('test_ef18_ef63_header_shows_identity_age_file_number_and_coverage', async () => {
    await openFile(aPatient({ is_ald: true }));

    const header = query(root, '[data-testid="patient-header"]');
    expect(query(header, '[data-testid="patient-heading"]').textContent).toContain(
      'Youssef Amrani',
    );
    expect(header.textContent).toContain('Homme · 42 ans');
    expect(header.textContent).toContain('CIN BE123456');
    expect(query(header, '[data-testid="patient-file-number"]').textContent).toContain(
      'P-2026-00012',
    );
    expect(header.textContent).toContain('CNSS');
    expect(header.textContent).toContain(text.ald);
    expect(query<HTMLInputElement>(root, '#patient-last_name').value).toBe('Amrani');
  });

  it('test_ef18_doctor_sees_four_counters_linking_to_filtered_lists', async () => {
    await openFile(aPatient(), DOCTOR_COUNTS, 'MEDECIN');

    expect(counterKeys()).toEqual([
      'appointments',
      'consultations',
      'documents',
      'invoices',
      'balance',
    ]);
    const appointments = query<HTMLAnchorElement>(
      root,
      '[data-counter="appointments"] a[data-testid="smart-counter"]',
    );
    expect(appointments.textContent).toContain('3');
    expect(appointments.textContent).toContain('Rendez-vous');
    expect(appointments.getAttribute('href')).toBe('/apps/agenda?patient=p-1');
  });

  it('test_rg30_secretary_sees_no_clinical_counters', async () => {
    await openFile(aPatient(), { appointments: 2, invoices: 1 }, 'SECRETAIRE');

    expect(counterKeys()).toEqual(['appointments', 'invoices', 'balance']);
    expect(root.textContent).not.toContain('Consultations');
    expect(root.textContent).not.toContain('Documents');
  });

  it('test_d54_balance_due_counter_opens_the_patient_invoices', async () => {
    await openFile(aPatient({ balance_due: '450.00' }), { appointments: 2, invoices: 1 });
    const counter = query<HTMLAnchorElement>(
      root,
      '[data-counter="balance"] a[data-testid="smart-counter"]',
    );
    expect(counter.textContent).toContain(formatMoney('450.00'));
    expect(counter.textContent).toContain(text.counters.balance);
    expect(query(counter, '[data-testid="smart-counter-value"]').className).toContain(
      'text-danger',
    );
    expect(counter.getAttribute('href')).toBe('/apps/billing?patient=p-1');
  });

  it('test_d54_no_balance_counter_nor_invoices_tab_without_balance_due', async () => {
    const patient: Partial<Patient> = aPatient();
    delete patient.balance_due;
    await openFile(patient as Patient, { appointments: 2 });
    expect(counterKeys()).toEqual(['appointments']);
    expect(tabLabels()).toEqual([text.record.tabs.appointments]);
  });

  it('test_ef12_incomplete_form_is_not_sent_and_focuses_first_error', async () => {
    await setup();
    await render();
    expect(root.textContent).toContain(text.createIntro);

    await click('[data-testid="form-save"]');

    expect(document.activeElement?.id).toBe('patient-last_name');
    expect(root.textContent).toContain(fr.validation.required);
    backend.expectNone('/api/patients/duplicate-check');
  });

  it('test_rg06_formats_checked_under_the_fields', async () => {
    await setup();
    await render();
    fillRequired();
    type('#patient-phone', '0812345678');
    type('#patient-cin', 'ABC123');
    type('#patient-birth_date', '2999-01-01');
    await click('[data-testid="form-save"]');

    expect(root.textContent).toContain(text.errors.phone);
    expect(root.textContent).toContain(text.errors.cin);
    expect(root.textContent).toContain(text.errors.birthFuture);
    backend.expectNone('/api/patients/duplicate-check');
  });

  it('test_ef13_no_close_file_creates_directly', async () => {
    await setup();
    await render();
    fillRequired();
    type('#patient-cin', 'be 456');
    await click('[data-testid="form-save"]');

    const check = duplicateCheck();
    expect(check.request.body).toEqual({
      last_name: 'Idrissi',
      first_name: 'Omar',
      birth_date: '1975-06-02',
      cin: 'BE456',
    });
    check.flush({ candidates: [] });
    await done();

    const request = createRequest();
    expect(request.request.body).toMatchObject({
      last_name: 'Idrissi',
      first_name: 'Omar',
      sex: 'M',
      birth_date: '1975-06-02',
      phone: '0770189321',
      cin: 'BE456',
      coverage_organism: 'NONE',
      is_ald: false,
    });
    expect(request.request.body.duplicate_justification).toBeUndefined();
    request.flush(
      aPatient({
        id: 'p-9',
        first_name: 'Omar',
        last_name: 'Idrissi',
        file_number: 'P-2026-00047',
      }),
      {
        status: 201,
        statusText: 'Created',
      },
    );
    await done();

    expect(success).toHaveBeenCalledWith(text.created('Omar Idrissi', 'P-2026-00047'));
    expect(navigate).toHaveBeenCalledWith('/apps/patients/p-9', { replaceUrl: true });
  });

  it('test_ef13_close_files_listed_create_anyway_requires_justification', async () => {
    await setup();
    await render();
    fillRequired();
    await click('[data-testid="form-save"]');
    duplicateCheck().flush({
      candidates: [candidate('identity', { first_name: 'Omar', last_name: 'Idrissi' })],
    });
    await done();

    const dialog = query(root, '[role="alertdialog"]');
    expect(dialog.textContent).toContain(text.duplicates.heading);
    const item = query(dialog, '[data-testid="duplicate-candidate"]');
    expect(item.textContent).toContain('Omar Idrissi');
    expect(item.textContent).toContain('P-2026-00012');
    expect(item.textContent).toContain('14/03/1984');
    expect(item.textContent).toContain(text.duplicates.match.identity);
    expect(query(item, '[data-testid="duplicate-open"]').getAttribute('href')).toBe(
      '/apps/patients/p-1',
    );
    // The save waits on the answer: the button stays disabled.
    expect(query<HTMLButtonElement>(root, '[data-testid="form-save"]').disabled).toBe(true);

    // No justification → nothing sent, error under the field, focus on it.
    await click('[data-testid="duplicate-create"]');
    expect(root.textContent).toContain(text.duplicates.justificationRequired);
    expect(document.activeElement?.id).toBe('patient-justification');
    backend.expectNone({ method: 'POST', url: '/api/patients' });

    type('#patient-justification', 'Homonyme : autre mère, autre adresse.');
    await click('[data-testid="duplicate-create"]');
    const request = createRequest();
    expect(request.request.body.duplicate_justification).toBe(
      'Homonyme : autre mère, autre adresse.',
    );
    request.flush(aPatient({ id: 'p-9', first_name: 'Omar', last_name: 'Idrissi' }), {
      status: 201,
      statusText: 'Created',
    });
    await done();
    expect(root.querySelector('[role="alertdialog"]')).toBeNull();
    expect(navigate).toHaveBeenCalledWith('/apps/patients/p-9', { replaceUrl: true });
  });

  it('test_ef13_edit_input_closes_the_dialog_quietly_and_keeps_the_input', async () => {
    await setup();
    await render();
    fillRequired();
    await click('[data-testid="form-save"]');
    duplicateCheck().flush({ candidates: [candidate('identity')] });
    await done();

    await click('[data-testid="duplicate-edit"]');

    expect(root.querySelector('[role="alertdialog"]')).toBeNull();
    expect(failure).not.toHaveBeenCalled();
    expect(query<HTMLInputElement>(root, '#patient-last_name').value).toBe('Idrissi');
    expect(query<HTMLButtonElement>(root, '[data-testid="form-save"]').disabled).toBe(false);
    backend.expectNone({ method: 'POST', url: '/api/patients' });
  });

  it('test_rg05_known_cin_blocks_the_creation', async () => {
    await setup();
    await render();
    fillRequired();
    type('#patient-cin', 'BE123456');
    await click('[data-testid="form-save"]');
    duplicateCheck().flush({ candidates: [candidate('cin')] });
    await done();

    const dialog = query(root, '[role="alertdialog"]');
    expect(dialog.textContent).toContain(text.duplicates.cinHeading);
    expect(dialog.textContent).toContain(text.duplicates.match.cin);
    expect(dialog.querySelector('[data-testid="duplicate-create"]')).toBeNull();
    expect(dialog.querySelector('#patient-justification')).toBeNull();
    await click('[data-testid="duplicate-edit"]');
    backend.expectNone({ method: 'POST', url: '/api/patients' });
  });

  it('test_rg05_file_saved_meanwhile_reopens_the_dialog', async () => {
    await setup();
    await render();
    fillRequired();
    await click('[data-testid="form-save"]');
    duplicateCheck().flush({ candidates: [] });
    await done();

    createRequest().flush(
      {
        code: 'duplicate_suspected',
        message: 'Une fiche proche existe.',
        fields: { duplicate_justification: ['Indiquez pourquoi.'] },
        candidates: [candidate('identity', { id: 'p-7' })],
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await done();

    expect(query(root, '[role="alertdialog"]').textContent).toContain(text.duplicates.heading);
    type('#patient-justification', 'Jumeaux, prénoms identiques.');
    await click('[data-testid="duplicate-create"]');
    const retry = createRequest();
    expect(retry.request.body.duplicate_justification).toBe('Jumeaux, prénoms identiques.');
    retry.flush(aPatient({ id: 'p-9' }), { status: 201, statusText: 'Created' });
    await done();
    expect(navigate).toHaveBeenCalledWith('/apps/patients/p-9', { replaceUrl: true });
  });

  it('test_rg26_edit_sends_fields_with_version', async () => {
    await openFile();
    type('#patient-phone', '0611223344');
    await click('[data-testid="form-save"]');

    const request = backend.expectOne({ method: 'PATCH', url: '/api/patients/p-1' });
    expect(request.request.body).toMatchObject({ phone: '0611223344', version: 3 });
    backend.expectNone('/api/patients/duplicate-check');
    request.flush(aPatient({ phone: '0611223344', version: 4 }));
    await done();
    expect(success).toHaveBeenCalledWith(text.saved('Youssef Amrani'));
  });

  it('test_ef17_archive_confirmation_names_the_patient_then_sends_version', async () => {
    await openFile();
    const archived = [...root.querySelectorAll<HTMLElement>('[data-testid="status-option"]')].find(
      (option) => option.textContent?.includes('Archivé'),
    );
    archived?.click();
    await done();

    const dialog = query(root, '[role="alertdialog"]');
    expect(dialog.textContent).toContain(text.confirm.archive.heading('Youssef Amrani'));
    expect(query(root, '[data-testid="action-body"]').textContent).toContain('P-2026-00012');

    await click('[data-testid="action-confirm"]');
    const request = backend.expectOne({ method: 'POST', url: '/api/patients/p-1/archive' });
    expect(request.request.body).toEqual({ version: 3 });
    request.flush(aPatient({ status: 'archived', version: 4 }));
    await done();

    expect(success).toHaveBeenCalledWith(text.done.archive('Youssef Amrani'));
    expect(query(root, '[data-testid="archived-banner"]').textContent).toContain(
      text.archivedBanner,
    );
    expect(root.querySelector('[data-testid="form-save"]')).toBeNull();
    expect(query<HTMLInputElement>(root, '#patient-last_name').disabled).toBe(true);
  });

  it('test_ef17_archived_file_is_read_only_and_restorable', async () => {
    await openFile(aPatient({ status: 'archived' }));
    expect(root.querySelector('[data-testid="form-save"]')).toBeNull();
    expect(root.querySelector('[data-testid="merge-action"]')).toBeNull();

    const active = [...root.querySelectorAll<HTMLElement>('[data-testid="status-option"]')].find(
      (option) => option.textContent?.includes('Actif'),
    );
    active?.click();
    await done();
    expect(query(root, '[role="alertdialog"]').textContent).toContain(
      text.confirm.restore.heading('Youssef Amrani'),
    );
    await click('[data-testid="action-confirm"]');
    backend
      .expectOne({ method: 'POST', url: '/api/patients/p-1/restore' })
      .flush(aPatient({ version: 4 }));
    await done();
    expect(success).toHaveBeenCalledWith(text.done.restore('Youssef Amrani'));
    expect(query<HTMLInputElement>(root, '#patient-last_name').disabled).toBe(false);
  });

  it('test_ef17_refused_archive_shows_the_server_message', async () => {
    await openFile();
    const archived = [...root.querySelectorAll<HTMLElement>('[data-testid="status-option"]')].find(
      (option) => option.textContent?.includes('Archivé'),
    );
    archived?.click();
    await done();
    await click('[data-testid="action-confirm"]');
    backend
      .expectOne({ method: 'POST', url: '/api/patients/p-1/archive' })
      .flush(
        { code: 'already_archived', message: 'Cette fiche est déjà archivée.', fields: {} },
        { status: 400, statusText: 'Bad Request' },
      );
    await done();
    expect(failure).toHaveBeenCalledWith('Cette fiche est déjà archivée.');
  });

  it('test_ef16_merged_file_is_read_only_and_links_to_the_kept_file', async () => {
    await setup();
    await render('p-2');
    backend
      .expectOne({ method: 'GET', url: '/api/patients/p-2' })
      .flush(aPatient({ id: 'p-2', status: 'merged', merged_into: 'p-1', cin: null }));
    await done();
    backend.expectOne({ method: 'GET', url: '/api/patients/p-2/counts' }).flush({});
    backend.expectOne({ method: 'GET', url: '/api/patients/p-1' }).flush(aPatient());
    await done();
    flushChatter();
    await done();
    flushTabs();
    await done();

    expect(query(root, '[data-testid="merged-banner"]').textContent).toContain(text.mergedBanner);
    const link = query<HTMLAnchorElement>(root, '[data-testid="merged-link"]');
    expect(link.getAttribute('href')).toBe('/apps/patients/p-1');
    expect(link.textContent).toContain('P-2026-00012');
    expect(root.querySelector('[data-testid="form-save"]')).toBeNull();
    expect(root.querySelector('[data-testid="status-option"]')).toBeNull();
    expect(root.textContent).toContain('Fusionné');
  });

  it('test_ef16_merge_action_opens_the_wizard_with_this_file_kept', async () => {
    await openFile();
    expect(query(root, '[data-testid="merge-action"]').getAttribute('href')).toBe(
      '/apps/patients/doublons?keep=p-1',
    );
  });

  it('test_d42_status_control_and_main_actions_live_in_the_identity_bar', async () => {
    await openFile();
    const bar = query(root, '[data-testid="patient-header"]');
    expect(bar.querySelector('[data-testid="merge-action"]')).not.toBeNull();
    expect(bar.querySelectorAll('[data-testid="status-option"]').length).toBeGreaterThan(0);
    expect(
      query(root, '[data-testid="form-view"]').querySelector('[data-testid="status-option"]'),
    ).toBeNull();
  });

  it('test_s9_4_unknown_file_opens_the_404_page', async () => {
    await setup();
    await render('p-404');
    backend
      .expectOne({ method: 'GET', url: '/api/patients/p-404' })
      .flush(
        { code: 'not_found', message: 'Introuvable', fields: {} },
        { status: 404, statusText: 'Not Found' },
      );
    await done();
    expect(navigate).toHaveBeenCalledWith('/404', { skipLocationChange: true });
  });

  it('test_s9_4_dirty_form_asks_before_leaving', async () => {
    await openFile();
    expect(fixture.componentInstance.canLeave()).toBe(true);

    type('#patient-city', 'Rabat');
    fixture.detectChanges();
    const answer = fixture.componentInstance.canLeave();
    expect(answer).toBeInstanceOf(Promise);
    await done();
    expect(root.textContent).toContain(fr.formView.leaveHeading);
    await click('[data-testid="leave-stay"]');
    await expect(answer).resolves.toBe(false);
  });
  function tabLabels(): string[] {
    return [...root.querySelectorAll('[data-testid="notebook-tab"]')].map(
      (tab) => tab.textContent?.trim() ?? '',
    );
  }

  const ALLERGIC_RECORD = {
    ...EMPTY_RECORD,
    allergies: [
      {
        id: 'al-1',
        patient: 'p-1',
        substance: 'Pénicillines',
        type: 'drug',
        severity: 'severe',
        is_archived: false,
        created_at: '',
        updated_at: '',
        version: 1,
      },
    ],
  };

  it('test_d11_clinical_tabs_hidden_for_secretary', async () => {
    await openFile(aPatient(), { appointments: 3, invoices: 2 }, 'SECRETAIRE');

    expect(tabLabels()).toEqual([text.record.tabs.appointments, text.record.tabs.invoices]);
    expect(root.querySelector('mc-record-tab')).toBeNull();
    expect(root.querySelector('mc-documents-tab')).toBeNull();
    expect(root.querySelector('[data-testid="allergy-chips"]')).toBeNull();
    expect(root.querySelector('[data-testid="export-record"]')).toBeNull();
    backend.expectNone((request) =>
      /\/(record|vitals|timeline|attachments)$|\/api\/consultations$/.test(request.url),
    );
  });

  it('test_d11_doctor_sees_the_record_tabs_and_allergy_chips', async () => {
    await openFile(aPatient(), DOCTOR_COUNTS, 'MEDECIN', ALLERGIC_RECORD);

    expect(tabLabels()).toEqual([
      text.record.tabs.record,
      text.record.tabs.consultations,
      text.record.tabs.documents,
      text.record.tabs.appointments,
      text.record.tabs.invoices,
    ]);
    expect(query(root, '[data-testid="allergy-chip"]').textContent).toContain(
      'Pénicillines · sévère',
    );
    expect(root.querySelector('[data-testid="export-record"]')).not.toBeNull();
  });

  it('test_ef33_doctor_starts_a_consultation_from_the_record', async () => {
    await openFile(aPatient({ id: 'p-1' }), DOCTOR_COUNTS, 'MEDECIN');
    const start = query<HTMLAnchorElement>(root, '[data-testid="start-consultation"]');
    expect(start.textContent).toContain(text.startConsultation);
    expect(start.getAttribute('href')).toBe('/apps/consultations/nouvelle?patient=p-1');
  });

  it('test_ef33_no_consultation_start_for_the_secretary_nor_an_archived_file', async () => {
    await openFile(aPatient(), { appointments: 3, invoices: 2 }, 'SECRETAIRE');
    expect(root.querySelector('[data-testid="start-consultation"]')).toBeNull();
    TestBed.resetTestingModule();
    await openFile(aPatient({ status: 'archived' }), DOCTOR_COUNTS, 'MEDECIN');
    expect(root.querySelector('[data-testid="start-consultation"]')).toBeNull();
  });

  it('test_ef18_next_appointment_in_the_identity_bar', async () => {
    await setup();
    await render('p-1');
    backend.expectOne({ method: 'GET', url: '/api/patients/p-1' }).flush(aPatient());
    await done();
    backend.expectOne({ method: 'GET', url: '/api/patients/p-1/counts' }).flush({});
    const next = backend.expectOne(
      (request) => request.url === '/api/appointments' && request.params.has('date_from'),
    );
    expect(next.request.params.getAll('status')).toEqual(['scheduled', 'confirmed']);
    next.flush({
      count: 1,
      next: null,
      previous: null,
      results: [{ id: 'a-1', start: '2030-06-12T09:20:00Z' }],
    });
    await done();
    flushChatter();
    flushTabs();
    await done();

    expect(query(root, '[data-testid="patient-next-appointment"]').textContent).toContain(
      `Prochain rendez-vous : 12/06/2030 à ${formatTime('2030-06-12T09:20:00Z')}`,
    );
  });

  it('test_d15_export_downloads_the_pdf_summary', async () => {
    const createUrl = vi.fn(() => 'blob:export');
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }),
    );
    await openFile(aPatient(), DOCTOR_COUNTS, 'MEDECIN');
    await click('[data-testid="export-record"]');
    await click('[data-testid="export-pdf"]');

    const pdf = backend.expectOne(
      (request) =>
        request.url === '/api/patients/p-1/export/pdf' && request.params.get('format') === 'pdf',
    );
    pdf.flush(new Blob(['%PDF'], { type: 'application/pdf' }));
    await done();

    expect(createUrl).toHaveBeenCalled();
    expect(success).toHaveBeenCalledWith(text.record.export.done('Youssef Amrani'));
    expect(root.querySelector('[data-testid="export-pdf"]')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('test_d15_failed_export_shows_the_error', async () => {
    await openFile(aPatient(), DOCTOR_COUNTS, 'MEDECIN');
    await click('[data-testid="export-record"]');
    await click('[data-testid="export-json"]');

    backend
      .expectOne('/api/patients/p-1/export')
      .flush(
        { code: 'server_error', message: 'L’export n’a pas pu être produit.', fields: {} },
        { status: 503, statusText: 'Unavailable' },
      );
    await done();

    expect(failure).toHaveBeenCalledWith('L’export n’a pas pu être produit.');
    expect(buttonByText(root, text.record.export.json).disabled).toBe(false);
  });
});
