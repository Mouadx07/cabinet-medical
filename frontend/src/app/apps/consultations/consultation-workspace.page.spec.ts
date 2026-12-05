import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { Consultation } from '../../core/api/models/consultation';
import { RoleEnum } from '../../core/api/models/role-enum';
import { settle } from '../../core/auth/testing/auth-fakes';
import { KEEP_ALIVE } from '../../core/http/http-context';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { buttonByText, query } from '../../testing/dom';
import { AUTOSAVE_INTERVAL_MS } from '../../ui/form-view/autosave';
import { aPatient } from '../patients/testing/patients-fixtures';
import { ConsultationWorkspacePage } from './consultation-workspace.page';
import { CONSULTATION_ID, PATIENT_ID, aConsultation } from './testing/consultation-fixtures';
import { aSoapDraftResponse } from './ai/testing/soap-draft-fixtures';
import { DictationButton } from './ai/dictation-button';

const text = fr.pages.consultations;
const URL = `/api/consultations/${CONSULTATION_ID}`;
const RECORD = {
  patient_id: PATIENT_ID,
  antecedents: { medical: [], surgical: [], family: [], habit: [] },
  allergies: [
    {
      id: 'al-1',
      substance: 'Pénicillines',
      severity: 'severe',
      type: 'drug',
      is_archived: false,
    },
  ],
  treatments: [],
};
const VITALS = {
  weight: [],
  bmi: [],
  glycemia: [],
  blood_pressure: [{ date: '2026-06-01T09:00:00Z', systolic: 132, diastolic: 84 }],
};

describe('ConsultationWorkspacePage (EF-33 → EF-37, RG-15, RG-16, RG-26, D-42)', () => {
  let backend: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;
  let success: ReturnType<typeof vi.spyOn>;
  let failure: ReturnType<typeof vi.spyOn>;
  let fixture: ComponentFixture<ConsultationWorkspacePage>;
  let root: HTMLElement;

  async function done(): Promise<void> {
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function setup(role: RoleEnum = 'MEDECIN'): Promise<void> {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...shellProviders()] });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn(role);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    success = vi.spyOn(TestBed.inject(NotificationService), 'success');
    failure = vi.spyOn(TestBed.inject(NotificationService), 'error');
    fixture = TestBed.createComponent(ConsultationWorkspacePage);
    fixture.componentRef.setInput('id', CONSULTATION_ID);
    root = fixture.nativeElement as HTMLElement;
    await done();
  }

  /** Opens the workspace on `consultation` (patient, record and vitals answered). */
  async function open(consultation: Consultation = aConsultation()): Promise<void> {
    await setup();
    backend.expectOne({ method: 'GET', url: URL }).flush(consultation);
    await done();
    await answerPatient();
  }

  /** Patient, medical record and vitals of the identity bar and the trend. */
  async function answerPatient(): Promise<void> {
    backend
      .expectOne(`/api/patients/${PATIENT_ID}`)
      .flush(aPatient({ id: PATIENT_ID, first_name: 'Youssef', last_name: 'Amrani' }));
    backend.expectOne(`/api/patients/${PATIENT_ID}/record`).flush(RECORD);
    backend.expectOne(`/api/patients/${PATIENT_ID}/vitals`).flush(VITALS);
    await done();
  }

  function input(testId: string): HTMLInputElement {
    return query<HTMLInputElement>(root, `[data-testid="${testId}"]`);
  }

  async function type(testId: string, value: string): Promise<void> {
    const field = input(testId);
    field.value = value;
    field.dispatchEvent(new Event('input'));
    await done();
  }

  async function blur(testId: string): Promise<void> {
    input(testId).dispatchEvent(new Event('blur'));
    await done();
  }

  async function tick(): Promise<void> {
    vi.advanceTimersByTime(AUTOSAVE_INTERVAL_MS);
    await done();
  }

  function patch(): TestRequest {
    return backend.expectOne({ method: 'PATCH', url: URL });
  }

  /** Lists of the « Ordonnances et documents » section (T-39), answered empty. */
  function answerDocuments(): void {
    const empty = { count: 0, next: null, previous: null, results: [] };
    backend
      .match((request) => request.url === '/api/prescriptions' && request.method === 'GET')
      .forEach((request) => request.flush(empty));
    backend
      .match((request) => request.url === `/api/consultations/${CONSULTATION_ID}/documents`)
      .forEach((request) => request.flush(empty));
  }

  afterEach(() => {
    vi.useRealTimers();
    answerDocuments();
    backend.verify();
  });

  it('test_ef34_two_panes_with_vitals_notes_and_the_ai_panel', async () => {
    await open(aConsultation({ systolic: 145, diastolic: 92, visit_reason: 'Suivi tension' }));
    expect(query(root, '[data-testid="patient-heading"]').textContent).toContain('Youssef Amrani');
    expect(query(root, '[data-testid="allergy-chip"]').textContent).toContain('Pénicillines');
    expect(input('vital-systolic').value).toBe('145');
    expect(input('note-visit_reason').value).toBe('Suivi tension');
    for (const field of ['anamnesis', 'examination', 'diagnosis', 'icd10_code', 'plan']) {
      expect(root.querySelector(`[data-testid="note-${field}"]`)).not.toBeNull();
    }
    expect(query(root, '[data-testid="ai-panel"]').textContent).toContain(text.ai.heading);
    // IA-F3 (T-52): the record summary sits above the SOAP assistant, nothing requested yet.
    expect(query(root, '[data-testid="summary-panel"]').textContent).toContain(
      text.summary.heading,
    );
    expect(query(root, '[data-testid="consultation-title"]').textContent).toContain(
      'Consultation du 01/12/2026',
    );
  });

  it('test_ef35_abnormal_value_is_highlighted_live_with_the_previous_reading', async () => {
    await open();
    await type('vital-systolic', '145');
    await type('vital-diastolic', '92');
    expect(input('vital-systolic').dataset['abnormal']).toBe('true');
    expect(query(root, '[data-testid="vitals-alert"]').textContent).toContain(
      'Tension au-dessus de 140/90 mmHg · 132/84 il y a',
    );
    await type('vital-systolic', '130');
    await type('vital-diastolic', '80');
    expect(input('vital-systolic').dataset['abnormal']).toBeUndefined();
    expect(root.querySelector('[data-testid="vitals-alert"]')).toBeNull();
  });

  it('test_ef35_out_of_range_value_is_refused_under_the_field', async () => {
    await open();
    await type('vital-temperature', '44');
    await blur('vital-temperature');
    expect(input('vital-temperature').getAttribute('aria-invalid')).toBe('true');
    expect(root.textContent).toContain('Valeur hors plage acceptée : de 32 à 43 °C.');
    // Not sent: the autosave waits for a valid value.
    await tick();
    backend.expectNone({ method: 'PATCH', url: URL });
  });

  it('test_rg15_systolic_not_above_diastolic_is_reported', async () => {
    await open();
    await type('vital-systolic', '80');
    await type('vital-diastolic', '90');
    await blur('vital-diastolic');
    expect(query(root, '[data-testid="bp-error"]').textContent).toContain(
      text.vitals.systolicAbove,
    );
  });

  it('test_ef34_bmi_is_computed_live', async () => {
    await open();
    await type('vital-weight', '82');
    await type('vital-height', '175');
    expect(input('vital-bmi').value).toBe('26,78');
  });

  it('test_ef36_autosaves_every_10_s_and_shows_the_time', async () => {
    await open();
    await type('note-anamnesis', 'Céphalées matinales');
    expect(query(root, '[data-testid="save-indicator"]').textContent).toContain(
      fr.saveIndicator.dirty,
    );
    await tick();
    const request = patch();
    expect(request.request.body).toEqual({ version: 1, anamnesis: 'Céphalées matinales' });
    request.flush(aConsultation({ anamnesis: 'Céphalées matinales', version: 2 }));
    await done();
    expect(query(root, '[data-testid="save-indicator"]').textContent).toMatch(
      /Enregistré à \d{2}:\d{2}/,
    );
    // Nothing new: no request at the next tick.
    await tick();
    backend.expectNone({ method: 'PATCH', url: URL });
  });

  it('test_rg26_next_patch_uses_the_version_of_the_last_response', async () => {
    await open();
    await type('note-plan', 'Bilan rénal');
    await tick();
    patch().flush(aConsultation({ plan: 'Bilan rénal', version: 7 }));
    await done();
    await type('note-plan', 'Bilan rénal et ionogramme');
    await tick();
    const second = patch();
    expect(second.request.body).toEqual({ version: 7, plan: 'Bilan rénal et ionogramme' });
    second.flush(aConsultation({ version: 8 }));
    await done();
  });

  it('test_ef36_hidden_tab_saves_at_once_with_keepalive', async () => {
    await open();
    await type('note-examination', 'RAS cardio-pulmonaire');
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await done();
    const request = patch();
    expect(request.request.context.get(KEEP_ALIVE)).toBe(true);
    expect(request.request.body).toEqual({ version: 1, examination: 'RAS cardio-pulmonaire' });
    request.flush(aConsultation({ version: 2 }));
    await done();
    visibility.mockRestore();
  });

  it('test_rg26_stale_version_opens_the_dialog_and_stops_saving', async () => {
    await open();
    await type('note-diagnosis', 'HTA');
    await tick();
    patch().flush(
      {
        code: 'stale_version',
        message: 'Modifiée entre-temps.',
        fields: {},
        modified_by: 'Dr Karim Alaoui',
        modified_at: '2026-12-01T10:00:00Z',
      },
      { status: 409, statusText: 'Conflict' },
    );
    await done();
    expect(document.body.textContent).toContain('Dr Karim Alaoui');
    expect(input('note-diagnosis').readOnly).toBe(true);
    await tick();
    backend.expectNone({ method: 'PATCH', url: URL });
  });

  it('test_rg16_finalized_meanwhile_reloads_read_only', async () => {
    await open();
    await type('note-diagnosis', 'HTA');
    await tick();
    patch().flush(
      { code: 'consultation_finalized', message: 'Finalisée.', fields: {} },
      { status: 409, statusText: 'Conflict' },
    );
    await done();
    expect(failure).toHaveBeenCalledWith(text.lockedReloaded);
    backend
      .expectOne({ method: 'GET', url: URL })
      .flush(aConsultation({ status: 'finalized', finalized_at: '2026-12-01T10:05:00Z' }));
    await done();
    await answerPatient();
    expect(input('note-diagnosis').readOnly).toBe(true);
    expect(root.querySelector('[data-testid="finalized-banner"]')).not.toBeNull();
  });

  it('test_ef34_server_validation_error_shows_under_the_field', async () => {
    await open();
    await type('note-icd10_code', 'I10');
    await tick();
    patch().flush(
      { code: 'validation_error', message: 'Erreur', fields: { icd10_code: ['Code inconnu.'] } },
      { status: 400, statusText: 'Bad Request' },
    );
    await done();
    expect(input('note-icd10_code').getAttribute('aria-invalid')).toBe('true');
    expect(root.textContent).toContain('Code inconnu.');
    // The refused field is not resent until it is edited.
    await tick();
    backend.expectNone({ method: 'PATCH', url: URL });
  });

  it('test_ef37_finalize_confirmation_names_the_patient_then_fields_are_read_only', async () => {
    await open();
    await type('note-plan', 'Contrôle 4 semaines');
    query<HTMLButtonElement>(root, '[data-testid="finalize"]').click();
    await done();
    expect(query(document.body, '[data-testid="finalize-body"]').textContent).toContain(
      'La consultation de Youssef Amrani du 01/12/2026 sera verrouillée',
    );
    query<HTMLButtonElement>(document.body, '[data-testid="finalize-confirm"]').click();
    await done();
    // The pending note is saved first, then the finalization uses the new version.
    patch().flush(aConsultation({ plan: 'Contrôle 4 semaines', version: 2 }));
    await done();
    const finalize = backend.expectOne({ method: 'POST', url: `${URL}/finalize` });
    expect(finalize.request.body).toEqual({ version: 2 });
    finalize.flush(
      aConsultation({
        plan: 'Contrôle 4 semaines',
        status: 'finalized',
        finalized_at: '2026-12-01T10:05:00Z',
        version: 3,
      }),
    );
    await done();
    expect(success).toHaveBeenCalledWith(text.finalize.done('Youssef Amrani'));
    expect(input('note-plan').readOnly).toBe(true);
    expect(input('vital-systolic').readOnly).toBe(true);
    expect(root.querySelector('[data-testid="finalize"]')).toBeNull();
    expect(query(root, '[data-testid="finalized-banner"]').textContent).toContain(
      'Consultation finalisée le 01/12/2026',
    );
  });

  it('test_ef38_finish_and_invoice_opens_draft_invoice', async () => {
    await open();
    query<HTMLButtonElement>(root, '[data-testid="finish-and-invoice"]').click();
    await done();
    expect(query(document.body, '[data-testid="finalize-body"]').textContent).toContain(
      text.finishAndInvoice.body('Youssef Amrani', '01/12/2026'),
    );
    query<HTMLButtonElement>(document.body, '[data-testid="finalize-confirm"]').click();
    await done();
    const request = backend.expectOne({
      method: 'POST',
      url: `${URL}/finalize-and-invoice`,
    });
    expect(request.request.body).toEqual({ version: 1 });
    request.flush({ id: 'inv-9', status: 'draft' });
    await done();
    backend.expectNone({ method: 'POST', url: `${URL}/finalize` });
    expect(success).toHaveBeenCalledWith(text.finishAndInvoice.done('Youssef Amrani'));
    expect(navigate).toHaveBeenCalledWith('/apps/billing/inv-9');
  });

  it('test_ef37_invalid_vitals_block_the_finalization', async () => {
    await open();
    await type('vital-spo2', '120');
    query<HTMLButtonElement>(root, '[data-testid="finalize"]').click();
    await done();
    expect(failure).toHaveBeenCalledWith(text.finalize.invalid);
    expect(document.body.querySelector('[data-testid="finalize-body"]')).toBeNull();
  });

  it('test_rg16_amendment_is_added_below_a_finalized_consultation', async () => {
    await open(
      aConsultation({ status: 'finalized', finalized_at: '2026-12-01T10:05:00Z', version: 3 }),
    );
    expect(query(root, '[data-testid="amendments-empty"]').textContent).toContain(
      text.amendments.empty,
    );
    query<HTMLButtonElement>(root, '[data-testid="amend-open"]').click();
    await done();
    query<HTMLButtonElement>(root, '[data-testid="amend-submit"]').click();
    await done();
    expect(root.textContent).toContain(fr.validation.required);
    backend.expectNone({ method: 'POST', url: `${URL}/amendments` });

    const motive = query<HTMLInputElement>(root, '#amend-motive');
    motive.value = 'Erreur de saisie';
    motive.dispatchEvent(new Event('input'));
    const body = query<HTMLTextAreaElement>(root, '#amend-text');
    body.value = 'Allergie à l’amoxicilline signalée par le patient.';
    body.dispatchEvent(new Event('input'));
    await done();
    query<HTMLButtonElement>(root, '[data-testid="amend-submit"]').click();
    await done();
    const create = backend.expectOne({ method: 'POST', url: `${URL}/amendments` });
    expect(create.request.body).toEqual({
      motive: 'Erreur de saisie',
      text: 'Allergie à l’amoxicilline signalée par le patient.',
    });
    create.flush({
      id: 'am-1',
      consultation: CONSULTATION_ID,
      text: 'Allergie à l’amoxicilline signalée par le patient.',
      motive: 'Erreur de saisie',
      author: 'user-medecin',
      author_name: 'Dr Salma Bennani',
      created_at: '2026-12-02T08:00:00Z',
    });
    await done();
    expect(success).toHaveBeenCalledWith(text.amendments.added);
    expect(query(root, '[data-testid="amendment"]').textContent).toContain('Erreur de saisie');
    expect(root.querySelector('[data-testid="amend-form"]')).toBeNull();
  });

  it('test_rg16_no_amendment_on_a_draft', async () => {
    await open();
    expect(root.querySelector('[data-testid="amendments"]')).toBeNull();
  });

  it('test_ef34_another_doctors_draft_is_read_only', async () => {
    await open(aConsultation({ doctor: 'other-doctor', doctor_name: 'Dr Karim Alaoui' }));
    expect(query(root, '[data-testid="read-only-banner"]').textContent).toContain(
      'Dr Karim Alaoui',
    );
    expect(input('note-plan').readOnly).toBe(true);
    expect(root.querySelector('[data-testid="finalize"]')).toBeNull();
    expect(root.querySelector('[data-testid="save-indicator"]')).toBeNull();
    // Another doctor's finalized consultation offers no amendment either (author only).
    expect(root.querySelector('[data-testid="amend-open"]')).toBeNull();
    // IA-F3 (T-52): the record summary is for the author of the draft only.
    expect(root.querySelector('[data-testid="summary-panel"]')).toBeNull();
  });

  it('test_s9_4_load_error_shows_retry', async () => {
    await setup();
    backend
      .expectOne(URL)
      .flush({ code: 'server_error', message: 'Erreur' }, { status: 500, statusText: 'Error' });
    await done();
    expect(query(root, '[data-testid="workspace-error"]').textContent).toContain(text.loadError);
    buttonByText(root, fr.formView.retry).click();
    await done();
    backend.expectOne(URL).flush(aConsultation());
    await done();
    await answerPatient();
    expect(root.querySelector('[data-testid="workspace-error"]')).toBeNull();
  });

  it('test_s9_4_patient_load_error_shows_only_the_error_panel', async () => {
    await setup();
    backend.expectOne({ method: 'GET', url: URL }).flush(aConsultation());
    await done();
    backend
      .expectOne(`/api/patients/${PATIENT_ID}`)
      .flush({ code: 'server_error', message: 'Erreur' }, { status: 500, statusText: 'Error' });
    backend.expectOne(`/api/patients/${PATIENT_ID}/record`).flush(RECORD);
    backend.expectOne(`/api/patients/${PATIENT_ID}/vitals`).flush(VITALS);
    await done();
    expect(root.querySelector('[data-testid="workspace-error"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="consultation-form"]')).toBeNull();
    buttonByText(root, fr.formView.retry).click();
    await done();
    backend.expectOne({ method: 'GET', url: URL }).flush(aConsultation());
    await done();
    await answerPatient();
    expect(root.querySelector('[data-testid="workspace-error"]')).toBeNull();
    expect(root.querySelector('[data-testid="finalize"]')).not.toBeNull();
  });

  it('test_s9_4_unknown_consultation_opens_the_not_found_page', async () => {
    await setup();
    backend
      .expectOne(URL)
      .flush(
        { code: 'not_found', message: 'Introuvable' },
        { status: 404, statusText: 'Not Found' },
      );
    await done();
    expect(navigate).toHaveBeenCalledWith('/404', { skipLocationChange: true });
  });

  it('test_rg30_forbidden_consultation_opens_the_403_page', async () => {
    await setup();
    backend
      .expectOne(URL)
      .flush(
        { code: 'permission_denied', message: 'Refusé' },
        { status: 403, statusText: 'Forbidden' },
      );
    await done();
    expect(navigate).toHaveBeenCalledWith('/403', { skipLocationChange: true });
  });

  // --- AI panel (T-35: RG-19, IA-03, IA-04, D-51) ----------------------------------------

  const AI_URL = `${URL}/ai/soap-draft`;

  async function generateDraft(): Promise<TestRequest> {
    query<HTMLButtonElement>(root, '[data-testid="ai-generate"]').click();
    await done();
    return backend.expectOne({ method: 'POST', url: AI_URL });
  }

  it('test_d51_generate_sends_the_sections_as_displayed', async () => {
    await open(aConsultation({ visit_reason: 'Suivi HTA', systolic: 145, diastolic: 92 }));
    await type('note-anamnesis', 'Céphalées matinales');
    const request = await generateDraft();
    expect(request.request.body).toEqual({
      notes: [
        'Motif : Suivi HTA',
        'Anamnèse : Céphalées matinales',
        'Constantes : TA 145/92 mmHg',
      ].join('\n'),
    });
    request.flush(aSoapDraftResponse());
    await done();
  });

  it('test_rg19_accepted_section_fills_the_field_is_tagged_and_autosaved', async () => {
    await open(aConsultation({ anamnesis: 'cephalees 1 sem' }));
    (await generateDraft()).flush(aSoapDraftResponse());
    await done();
    expect(input('note-anamnesis').value).toBe('cephalees 1 sem');
    query<HTMLButtonElement>(root, '[data-testid="ai-accept-subjectif"]').click();
    await done();
    const accepted = 'Céphalées matinales depuis une semaine, sans douleur thoracique.';
    expect(input('note-anamnesis').value).toBe(accepted);
    const tag = query(root, '#note-anamnesis-tag');
    expect(tag.textContent).toContain(text.ai.tag);
    expect(input('note-anamnesis').getAttribute('aria-describedby')).toContain(
      'note-anamnesis-tag',
    );
    expect(root.querySelector('#note-plan-tag')).toBeNull();

    await tick();
    const request = patch();
    expect(request.request.body).toEqual({
      version: 1,
      anamnesis: accepted,
      ai_sections: ['anamnesis'],
    });
    request.flush(aConsultation({ anamnesis: accepted, ai_sections: ['anamnesis'], version: 2 }));
    await done();
    // IA-03: accepting never finalizes; the consultation is still a draft.
    backend.expectNone(`${URL}/finalize`);
    expect(fixture.componentInstance.consultation()?.status).toBe('draft');
    expect(root.querySelector('[data-testid="finalized-banner"]')).toBeNull();
    // RG-19: the tag stays when the doctor edits the accepted text afterwards.
    await type('note-anamnesis', `${accepted} Pas de fièvre.`);
    expect(root.querySelector('#note-anamnesis-tag')).not.toBeNull();
    await tick();
    const edit = patch();
    expect(edit.request.body).toEqual({ version: 2, anamnesis: `${accepted} Pas de fièvre.` });
    edit.flush(aConsultation({ version: 3 }));
    await done();
  });

  it('test_rg19_saved_ai_tags_are_shown_when_the_consultation_opens', async () => {
    await open(aConsultation({ plan: 'Bilan rénal', ai_sections: ['plan'] }));
    expect(query(root, '#note-plan-tag').textContent).toContain(text.ai.tag);
    expect(root.querySelector('#note-anamnesis-tag')).toBeNull();
  });

  it('test_ia04_ai_failure_keeps_the_notes_untouched', async () => {
    await open(aConsultation({ anamnesis: 'Toux sèche' }));
    (await generateDraft()).flush(
      { code: 'ai_unavailable', message: 'Assistant indisponible, vos notes sont conservées.' },
      { status: 503, statusText: 'Service Unavailable' },
    );
    await done();
    expect(query(root, '[data-testid="ai-error"]').textContent).toContain(
      'Assistant indisponible, vos notes sont conservées.',
    );
    expect(input('note-anamnesis').value).toBe('Toux sèche');
    await tick();
    backend.expectNone({ method: 'PATCH', url: URL });
  });

  it('test_ia03_no_generate_for_a_finalized_consultation', async () => {
    await open(aConsultation({ status: 'finalized', finalized_at: '2026-12-01T10:00:00Z' }));
    expect(root.querySelector('[data-testid="ai-generate"]')).toBeNull();
  });

  it('test_ef36_leaving_saves_the_draft_first', async () => {
    await open();
    await type('note-visit_reason', 'Suivi');
    const leaving = fixture.componentInstance.canLeave();
    await done();
    patch().flush(aConsultation({ visit_reason: 'Suivi', version: 2 }));
    expect(await leaving).toBe(true);
  });

  it('test_ef36_leaving_with_an_invalid_value_asks_first', async () => {
    await open();
    await type('vital-heart_rate', '400');
    const leaving = fixture.componentInstance.canLeave();
    await done();
    expect(query(document.body, '[data-testid="leave-body"]').textContent).toContain(
      'Consultation du 01/12/2026',
    );
    query<HTMLButtonElement>(document.body, '[data-testid="leave-stay"]').click();
    expect(await leaving).toBe(false);
  });
  it('test_ef39_prescrire_creates_a_draft_and_opens_it', async () => {
    await open();
    answerDocuments();
    expect(query(root, '[data-testid="consultation-documents"]')).toBeTruthy();
    buttonByText(root, fr.pages.prescriptions.section.prescribe).click();
    await done();
    const request = backend.expectOne({ method: 'POST', url: '/api/prescriptions' });
    expect(request.request.body).toEqual({ consultation: CONSULTATION_ID });
    request.flush({ id: 'pr-new' });
    await done();
    expect(navigate).toHaveBeenCalledWith('/apps/prescriptions/pr-new');
  });

  it('test_ef39_prescrire_with_unsavable_input_creates_nothing', async () => {
    await open();
    answerDocuments();
    await type('vital-systolic', 'abc');
    buttonByText(root, fr.pages.prescriptions.section.prescribe).click();
    await done();
    backend.expectNone({ method: 'POST', url: '/api/prescriptions' });
    expect(failure).toHaveBeenCalledWith(fr.pages.prescriptions.section.prescribeUnsaved);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('test_ef39_prescrire_is_for_the_author_only', async () => {
    await open(aConsultation({ doctor: 'someone-else', doctor_name: 'Dr Alaoui' }));
    expect(root.querySelector('[data-testid="prescribe"]')).toBeNull();
    expect(root.querySelector('[data-testid="document-write"]')).toBeNull();
  });

  // --- T-51 dictation (M-15, IA-F2, IA-10) -------------------------------------------------

  function dictation(): DictationButton | null {
    const found = fixture.debugElement.query(By.directive(DictationButton));
    return found ? (found.componentInstance as DictationButton) : null;
  }

  /** What the « Dicter » button emits once the server has transcribed the recording. */
  async function dictate(spoken: string): Promise<void> {
    const button = dictation();
    expect(button).not.toBeNull();
    button?.transcribed.emit(spoken);
    await done();
  }

  it('test_ia_f2_dicter_button_sits_in_the_notes_heading', async () => {
    await open();
    const notes = query(root, '[data-testid="notes"]');
    expect(notes.querySelector('[data-testid="dictation-start"]')).not.toBeNull();
    expect(query(root, '[data-testid="dictation-start"]').getAttribute('aria-label')).toBe(
      text.dictation.startLabel(text.notes.anamnesis),
    );
  });

  it('test_ia_f2_dictated_text_is_inserted_at_the_cursor_and_autosaved', async () => {
    await open(aConsultation({ plan: 'Bilan rénal. Contrôle 4 sem.' }));
    const plan = input('note-plan') as unknown as HTMLTextAreaElement;
    plan.dispatchEvent(new Event('focus'));
    plan.setSelectionRange(12, 12);
    await done();
    expect(query(root, '[data-testid="dictation-start"]').getAttribute('aria-label')).toBe(
      text.dictation.startLabel(text.notes.plan),
    );

    await dictate('Ionogramme sanguin.');

    const value = 'Bilan rénal. Ionogramme sanguin. Contrôle 4 sem.';
    expect(plan.value).toBe(value);
    expect(success).toHaveBeenCalledWith(text.dictation.inserted(text.notes.plan));
    // Dictation is the doctor's own text: never tagged as an AI draft (RG-19).
    expect(root.querySelector('#note-plan-tag')).toBeNull();
    await tick();
    const request = patch();
    expect(request.request.body).toEqual({ version: 1, plan: value });
    request.flush(aConsultation({ plan: value, version: 2 }));
    await done();
  });

  it('test_ia_f2_selected_text_is_replaced_by_the_dictation', async () => {
    await open(aConsultation({ examination: 'TA 120/80, FC 70.' }));
    const exam = input('note-examination') as unknown as HTMLTextAreaElement;
    exam.dispatchEvent(new Event('focus'));
    exam.setSelectionRange(3, 9);
    await done();

    await dictate('145/92');

    expect(exam.value).toBe('TA 145/92, FC 70.');
    await tick();
    patch().flush(aConsultation({ version: 2 }));
    await done();
  });

  it('test_ia_f2_without_a_cursor_the_text_goes_at_the_end_of_anamnese', async () => {
    await open(aConsultation({ anamnesis: 'Toux sèche.' }));

    await dictate('Depuis trois jours.');

    expect(input('note-anamnesis').value).toBe('Toux sèche. Depuis trois jours.');
    await tick();
    patch().flush(aConsultation({ version: 2 }));
    await done();
  });

  it('test_ia_f2_icd10_code_never_receives_dictation', async () => {
    await open(aConsultation({ anamnesis: '' }));
    input('note-icd10_code').dispatchEvent(new Event('focus'));
    await done();

    await dictate('Céphalées.');

    expect(input('note-icd10_code').value).toBe('');
    expect(input('note-anamnesis').value).toBe('Céphalées.');
    await tick();
    patch().flush(aConsultation({ version: 2 }));
    await done();
  });

  it('test_ia_f2_no_dictation_on_a_finalized_or_another_doctors_consultation', async () => {
    await open(aConsultation({ status: 'finalized', finalized_at: '2026-12-01T10:00:00Z' }));
    expect(dictation()).toBeNull();
    expect(root.querySelector('[data-testid="dictation-start"]')).toBeNull();
  });

  it('test_ia_f2_no_dictation_for_another_doctor', async () => {
    await open(aConsultation({ doctor: 'someone-else', doctor_name: 'Dr Alaoui' }));
    expect(dictation()).toBeNull();
  });
});
