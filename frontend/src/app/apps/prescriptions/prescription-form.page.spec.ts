import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { AllergyAlert } from '../../core/api/models/allergy-alert';
import { Me } from '../../core/api/models/me';
import { Prescription } from '../../core/api/models/prescription';
import { PrescriptionLine } from '../../core/api/models/prescription-line';
import { settle } from '../../core/auth/testing/auth-fakes';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { query } from '../../testing/dom';
import { AUTOCOMPLETE_DEBOUNCE_MS } from '../../ui/forms/autocomplete';
import { aPatient } from '../patients/testing/patients-fixtures';
import { PrescriptionFormPage } from './prescription-form.page';

const text = fr.pages.prescriptions;
const ID = '77777777-7777-4777-8777-777777777777';
const API = `/api/prescriptions/${ID}`;
const PATIENT_ID = 'p-1';
const AUTHOR = 'user-medecin';
const RECORD = {
  patient_id: PATIENT_ID,
  antecedents: { medical: [], surgical: [], family: [], habit: [] },
  allergies: [
    { id: 'al-1', substance: 'Pénicillines', severity: 'severe', type: 'drug', is_archived: false },
  ],
  treatments: [],
};
const AMOXICILLIN = {
  id: 'm-1',
  dci: 'Amoxicilline',
  strength: '500 mg',
  form: 'gélule',
  therapeutic_class: 'Pénicillines',
  brand_name: '',
};
const ALERT: AllergyAlert = {
  line: 0,
  allergy: 'al-1',
  substance: 'Pénicillines',
  matched_on: 'class',
};

function aLine(overrides: Partial<PrescriptionLine> = {}): PrescriptionLine {
  return {
    id: 'l-1',
    position: 1,
    medication: 'm-1',
    medication_name: 'Amoxicilline 500 mg, gélule',
    label: '',
    dosage: '500 mg',
    form: 'gélule',
    posology: '1 gélule 3 fois par jour',
    duration_days: 7,
    quantity: 2,
    display_name: 'Amoxicilline 500 mg',
    override_justification: '',
    ...overrides,
  };
}

function aPrescription(overrides: Partial<Prescription> = {}): Prescription {
  return {
    id: ID,
    consultation: 'c-1',
    patient: PATIENT_ID,
    patient_detail: {
      id: PATIENT_ID,
      file_number: 'P-2026-00012',
      first_name: 'Youssef',
      last_name: 'Amrani',
    },
    doctor: AUTHOR,
    doctor_name: 'Dr Karim Benali',
    status: 'draft',
    number: null,
    validated_at: null,
    cancelled_at: null,
    cancel_reason: '',
    renewed_from: null,
    lines: [],
    allergy_alerts: [],
    created_at: '2026-12-04T09:00:00Z',
    updated_at: '2026-12-04T09:00:00Z',
    version: 1,
    ...overrides,
  };
}

const VALIDATED = aPrescription({
  status: 'validated',
  number: 'ORD-2026-00012',
  validated_at: '2026-12-04T10:00:00Z',
  lines: [aLine()],
  version: 3,
});

describe('PrescriptionFormPage (EF-39 → EF-44, RG-17, RG-18, RG-26)', () => {
  let backend: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;
  let success: ReturnType<typeof vi.spyOn>;
  let failure: ReturnType<typeof vi.spyOn>;
  let fixture: ComponentFixture<PrescriptionFormPage>;
  let root: HTMLElement;

  async function done(): Promise<void> {
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function setup(user: Partial<Me> = {}): Promise<void> {
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...shellProviders()] });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn('MEDECIN', { id: AUTHOR, ...user });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    success = vi.spyOn(TestBed.inject(NotificationService), 'success');
    failure = vi.spyOn(TestBed.inject(NotificationService), 'error');
    fixture = TestBed.createComponent(PrescriptionFormPage);
    fixture.componentRef.setInput('id', ID);
    root = fixture.nativeElement as HTMLElement;
    await done();
  }

  /** Opens the form on `prescription` (patient, record and favorites answered). */
  async function open(
    prescription: Prescription = aPrescription(),
    user: Partial<Me> = {},
  ): Promise<void> {
    await setup(user);
    backend.expectOne({ method: 'GET', url: API }).flush(prescription);
    await done();
    backend.expectOne(`/api/patients/${PATIENT_ID}`).flush(aPatient());
    backend.expectOne(`/api/patients/${PATIENT_ID}/record`).flush(RECORD);
    await done();
    for (const request of backend.match('/api/prescription-templates')) {
      request.flush({
        count: 1,
        next: null,
        previous: null,
        results: [
          {
            id: 't-1',
            name: 'Angine',
            is_archived: false,
            lines: [
              aLine({
                id: 'tl-1',
                medication: null,
                medication_name: null,
                label: 'Paracétamol 1 g',
                dosage: '',
                form: '',
              }),
            ],
            created_at: '2026-11-01T09:00:00Z',
            updated_at: '2026-11-01T09:00:00Z',
            version: 1,
          },
        ],
      });
    }
    await done();
  }

  function el<T extends HTMLElement = HTMLElement>(testId: string, scope: ParentNode = root): T {
    return query<T>(scope, `[data-testid="${testId}"]`);
  }

  function all(testId: string): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`));
  }

  async function click(testId: string): Promise<void> {
    el<HTMLButtonElement>(testId).click();
    await done();
  }

  async function fill(field: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
    field.value = value;
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new Event('blur'));
    await done();
  }

  /** Typing without leaving the field (leaving closes the suggestions). */
  async function typeIn(field: HTMLInputElement, value: string): Promise<void> {
    field.value = value;
    field.dispatchEvent(new Event('input'));
    await done();
  }

  function lineInput(index: number, field: string): HTMLInputElement {
    return query<HTMLInputElement>(root, `#line-${index}-${field}`);
  }

  async function submit(testId: string): Promise<void> {
    el<HTMLFormElement>(testId).dispatchEvent(new Event('submit'));
    await done();
  }

  /** The suggestions' pause after the last key (real time: `settle` needs real timers). */
  async function debounce(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, AUTOCOMPLETE_DEBOUNCE_MS + 20));
    await done();
  }

  function patch(): TestRequest {
    return backend.expectOne({ method: 'PATCH', url: API });
  }

  function conflict(request: TestRequest, body: Record<string, unknown>): void {
    request.flush({ fields: {}, ...body }, { status: 409, statusText: 'Conflict' });
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    backend.verify();
  });

  it('test_ef39_draft_shows_the_editor_the_statusbar_and_the_allergies', async () => {
    await open(aPrescription({ lines: [aLine()] }));
    expect(el('prescription-title').textContent).toContain(text.draftTitle);
    expect(el('allergy-chip').textContent).toContain('Pénicillines');
    expect(root.querySelector('[aria-current="step"]')?.textContent).toContain('Brouillon');
    expect(lineInput(0, 'text').value).toBe('Amoxicilline 500 mg, gélule');
    expect(lineInput(0, 'posology').value).toBe('1 gélule 3 fois par jour');
    expect(el('save')).toBeTruthy();
    expect(el('validate')).toBeTruthy();
  });

  it('test_ef39_empty_draft_shows_the_empty_state_with_add_line', async () => {
    await open();
    expect(el('lines-empty').textContent).toContain(text.lines.emptyTitle);
    await click('line-add');
    expect(all('line')).toHaveLength(1);
    expect(document.activeElement).toBe(lineInput(0, 'text'));
  });

  it('test_ef39_adds_a_catalog_line_and_a_free_text_line_and_saves_them', async () => {
    await open();
    await click('line-add');
    await typeIn(lineInput(0, 'text'), 'amox');
    await debounce();
    backend
      .expectOne(
        (request) => request.url === '/api/medications' && request.params.get('search') === 'amox',
      )
      .flush({ count: 1, next: null, previous: null, results: [AMOXICILLIN] });
    await done();
    el('autocomplete-option').dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
    );
    await done();
    expect(lineInput(0, 'dosage').value).toBe('500 mg');
    expect(lineInput(0, 'form').value).toBe('gélule');
    await fill(lineInput(0, 'posology'), '1 gélule matin et soir');

    await click('line-add');
    await typeIn(lineInput(1, 'text'), 'Sérum physiologique');
    await debounce();
    backend
      .expectOne((request) => request.url === '/api/medications')
      .flush({ count: 0, next: null, previous: null, results: [] });
    await done();
    await fill(lineInput(1, 'posology'), 'lavage nasal');

    await click('save');
    const request = patch();
    expect(request.request.body).toEqual({
      version: 1,
      lines: [
        {
          medication: 'm-1',
          label: '',
          dosage: '500 mg',
          form: 'gélule',
          posology: '1 gélule matin et soir',
          duration_days: null,
          quantity: 1,
        },
        {
          medication: null,
          label: 'Sérum physiologique',
          dosage: '',
          form: '',
          posology: 'lavage nasal',
          duration_days: null,
          quantity: 1,
        },
      ],
    });
    request.flush(
      aPrescription({
        version: 2,
        lines: [
          aLine(),
          aLine({
            id: 'l-2',
            position: 2,
            medication: null,
            medication_name: null,
            label: 'Sérum physiologique',
          }),
        ],
      }),
    );
    await done();
    expect(success).toHaveBeenCalledWith(text.saved);
    expect(root.querySelector('[data-testid="dirty"]')).toBeNull();
  });

  it('test_ef39_posology_required_blocks_the_save_and_focuses_the_first_error', async () => {
    await open();
    await click('line-add');
    await fill(lineInput(0, 'text'), 'Paracétamol');
    await click('save');
    backend.expectNone({ method: 'PATCH', url: API });
    expect(failure).toHaveBeenCalledWith(text.invalid);
    expect(lineInput(0, 'posology').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(lineInput(0, 'posology'));
  });

  it('test_ef39_duration_outside_1_to_365_and_quantity_outside_1_to_999_are_refused_inline', async () => {
    await open(aPrescription({ lines: [aLine()] }));
    await fill(lineInput(0, 'duration'), '400');
    await fill(lineInput(0, 'quantity'), '1000');
    expect(root.textContent).toContain(text.lines.durationRange);
    expect(root.textContent).toContain(text.lines.quantityRange);
    await click('save');
    backend.expectNone({ method: 'PATCH', url: API });
  });

  it('test_ef40_rg18_allergy_dialog_blocks_until_the_justification_has_10_characters', async () => {
    await open(aPrescription({ lines: [aLine()] }));
    await fill(lineInput(0, 'posology'), '1 gélule 2 fois par jour');
    await click('save');
    conflict(patch(), { code: 'allergy_alert', message: 'Allergie.', alerts: [ALERT] });
    await done();

    const dialog = el('allergy-dialog');
    expect(root.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(el('allergy-item').textContent).toContain('Pénicillines');
    expect(el('allergy-item').textContent).toContain('classe thérapeutique');
    const justification = el<HTMLTextAreaElement>('allergy-justification', dialog);
    await fill(justification, '  trop co ');
    await submit('allergy-dialog');
    backend.expectNone({ method: 'PATCH', url: API });
    expect(root.textContent).toContain(text.allergy.tooShort);
    expect(document.activeElement).toBe(justification);

    await fill(justification, '  Tolérance documentée en 2024 ');
    await submit('allergy-dialog');
    const retry = patch();
    expect(retry.request.body.lines[0].override_justification).toBe('Tolérance documentée en 2024');
    retry.flush(
      aPrescription({
        version: 2,
        lines: [aLine({ override_justification: 'Tolérance documentée en 2024' })],
        allergy_alerts: [ALERT],
      }),
    );
    await done();
    expect(root.querySelector('[data-testid="allergy-dialog"]')).toBeNull();
    expect(el('line-alert').textContent).toContain('Tolérance documentée en 2024');
    expect(success).toHaveBeenCalledWith(text.saved);
  });

  it('test_ef40_rg18_changing_a_justified_line_drops_its_justification', async () => {
    const justified = aLine({ override_justification: 'Tolérance documentée en 2024' });
    await open(aPrescription({ lines: [justified], allergy_alerts: [ALERT] }));
    await typeIn(lineInput(0, 'text'), 'Céfuroxime 500 mg');
    await click('save');
    const request = patch();
    expect('override_justification' in request.request.body.lines[0]).toBe(false);
    request.flush(aPrescription({ version: 2, lines: [justified] }));
    await done();
  });

  it('test_ef40_rg18_choosing_another_catalog_drug_drops_the_justification', async () => {
    const justified = aLine({ override_justification: 'Tolérance documentée en 2024' });
    await open(aPrescription({ lines: [justified], allergy_alerts: [ALERT] }));
    await typeIn(lineInput(0, 'text'), 'amox');
    await debounce();
    backend
      .expectOne((request) => request.url === '/api/medications')
      .flush({
        count: 1,
        next: null,
        previous: null,
        results: [{ ...AMOXICILLIN, id: 'm-2', strength: '1 g', form: 'comprimé' }],
      });
    await done();
    el('autocomplete-option').dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
    );
    await done();
    await click('save');
    const request = patch();
    expect(request.request.body.lines[0].medication).toBe('m-2');
    expect('override_justification' in request.request.body.lines[0]).toBe(false);
    request.flush(aPrescription({ version: 2, lines: [justified] }));
    await done();
  });

  it('test_ef40_rg18_back_closes_the_dialog_without_saving', async () => {
    await open(aPrescription({ lines: [aLine()] }));
    await fill(lineInput(0, 'posology'), 'autre');
    await click('save');
    conflict(patch(), { code: 'allergy_alert', message: 'Allergie.', alerts: [ALERT] });
    await done();
    await click('allergy-back');
    expect(root.querySelector('[data-testid="allergy-dialog"]')).toBeNull();
    expect(el('line-alert').textContent).toContain('Pénicillines');
  });

  it('test_rg17_validate_confirms_naming_the_patient_then_numbers_and_locks', async () => {
    await open(aPrescription({ lines: [aLine()] }));
    await click('validate');
    expect(el('validate-body').textContent).toContain('Youssef Amrani');
    await click('validate-confirm');
    const request = backend.expectOne({ method: 'POST', url: `${API}/validate` });
    expect(request.request.body).toEqual({ version: 1 });
    request.flush(VALIDATED);
    await done();
    expect(success).toHaveBeenCalledWith(text.validate.done('ORD-2026-00012'));
    expect(el('prescription-title').textContent).toContain('ORD-2026-00012');
    expect(el('validated-banner')).toBeTruthy();
    expect(root.querySelector('[data-testid="lines-form"]')).toBeNull();
    expect(el('lines-list').textContent).toContain('Amoxicilline 500 mg');
  });

  it('test_rg17_empty_prescription_cannot_be_validated', async () => {
    await open();
    await click('validate');
    expect(failure).toHaveBeenCalledWith(text.validate.empty);
    expect(root.querySelector('[data-testid="validate-body"]')).toBeNull();
  });

  it('test_ef40_rg18_allergy_alert_raised_by_validate_then_override_validates', async () => {
    await open(aPrescription({ lines: [aLine()] }));
    await click('validate');
    await click('validate-confirm');
    conflict(backend.expectOne({ method: 'POST', url: `${API}/validate` }), {
      code: 'allergy_alert',
      message: 'Allergie.',
      alerts: [ALERT],
    });
    await done();
    expect(el('allergy-override').textContent).toContain(text.allergy.overrideValidate);
    await fill(el<HTMLTextAreaElement>('allergy-justification'), 'Tolérance documentée en 2024');
    await submit('allergy-dialog');
    patch().flush(
      aPrescription({
        version: 2,
        lines: [aLine({ override_justification: 'Tolérance documentée en 2024' })],
      }),
    );
    await done();
    const validate = backend.expectOne({ method: 'POST', url: `${API}/validate` });
    expect(validate.request.body).toEqual({ version: 2 });
    validate.flush({ ...VALIDATED, version: 4 });
    await done();
    expect(el('validated-banner')).toBeTruthy();
    expect(success).toHaveBeenCalledWith(text.validate.done('ORD-2026-00012'));
  });

  it('test_rg26_stale_version_on_save_opens_the_stale_dialog', async () => {
    await open(aPrescription({ lines: [aLine()] }));
    await fill(lineInput(0, 'posology'), 'autre');
    await click('save');
    conflict(patch(), {
      code: 'stale_version',
      message: 'Modifiée entre-temps.',
      modified_by: 'Dr Karim Alaoui',
      modified_at: '2026-12-04T10:00:00Z',
    });
    await done();
    expect(el('stale-sentence').textContent).toContain('Dr Karim Alaoui');
    expect(lineInput(0, 'posology').value).toBe('autre');
  });

  it('test_rg17_non_author_doctor_sees_it_read_only', async () => {
    await open(aPrescription({ lines: [aLine()] }), { id: 'other-doctor' });
    expect(el('read-only-banner').textContent).toContain('Dr Karim Benali');
    for (const testId of ['save', 'validate', 'cancel-open', 'line-add', 'favorites']) {
      expect(root.querySelector(`[data-testid="${testId}"]`)).toBeNull();
    }
    expect(el('lines-list').textContent).toContain('Amoxicilline 500 mg');
  });

  it('test_ef44_renew_is_hidden_for_a_non_author_doctor_who_keeps_the_pdf', async () => {
    await open(VALIDATED, { id: 'other-doctor' });
    expect(root.querySelector('[data-testid="renew"]')).toBeNull();
    expect(el('pdf-preview-open')).toBeTruthy();
    expect(el('pdf-download-direct')).toBeTruthy();
  });

  it('test_ef44_renew_creates_a_draft_and_opens_it', async () => {
    await open(VALIDATED);
    await click('renew');
    backend
      .expectOne({ method: 'POST', url: `${API}/renew` })
      .flush(aPrescription({ id: 'new-id', renewed_from: ID, lines: [aLine()] }));
    await done();
    expect(success).toHaveBeenCalledWith(text.renew.done);
    expect(navigate).toHaveBeenCalledWith('/apps/prescriptions/new-id');
  });

  it('test_rg17_cancel_requires_a_reason_then_shows_it_struck_through', async () => {
    await open(VALIDATED);
    await click('cancel-open');
    expect(el('cancel-body').textContent).toContain('ORD-2026-00012');
    // An empty reason: inline error, nothing sent.
    el<HTMLButtonElement>('cancel-confirm').click();
    await done();
    backend.expectNone({ method: 'POST', url: `${API}/cancel` });
    expect(el('cancel-reason').getAttribute('aria-invalid')).toBe('true');

    await fill(el<HTMLInputElement>('cancel-reason'), 'Erreur de patient');
    el<HTMLButtonElement>('cancel-confirm').click();
    await done();
    const request = backend.expectOne({ method: 'POST', url: `${API}/cancel` });
    expect(request.request.body).toEqual({ version: 3, reason: 'Erreur de patient' });
    request.flush({
      ...VALIDATED,
      status: 'cancelled',
      cancelled_at: '2026-12-04T11:00:00Z',
      cancel_reason: 'Erreur de patient',
      version: 4,
    });
    await done();
    expect(el('cancelled-banner').textContent).toContain('Erreur de patient');
    expect(el('lines').classList).toContain('line-through');
    expect(root.querySelector('[data-testid="cancel-open"]')).toBeNull();
    expect(root.querySelector('[data-testid="renew"]')).toBeNull();
  });

  it('test_ef41_pdf_preview_shows_the_document_and_downloads_it', async () => {
    const createUrl = vi.fn(() => 'blob:prescription');
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }),
    );
    await open(VALIDATED);
    await click('pdf-preview-open');
    backend
      .expectOne({ method: 'GET', url: `${API}/pdf` })
      .flush(new Blob(['%PDF'], { type: 'application/pdf' }));
    await done();
    expect(el('pdf-frame')).toBeTruthy();
    expect(createUrl).toHaveBeenCalled();
  });

  it('test_ef43_pdf_preview_error_shows_retry', async () => {
    const createUrl = vi.fn(() => 'blob:prescription');
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }),
    );
    await open(VALIDATED);
    await click('pdf-preview-open');
    backend
      .expectOne({ method: 'GET', url: `${API}/pdf` })
      .flush(new Blob(['{}']), { status: 500, statusText: 'Server Error' });
    await done();
    expect(el('pdf-error').textContent).toContain(text.pdf.error);
    await click('pdf-retry');
    backend
      .expectOne({ method: 'GET', url: `${API}/pdf` })
      .flush(new Blob(['%PDF'], { type: 'application/pdf' }));
    await done();
    expect(el('pdf-frame')).toBeTruthy();
  });

  it('test_ef39_favorite_lines_are_appended_and_the_draft_saved_as_favorite', async () => {
    await open(aPrescription({ lines: [aLine()] }));
    const select = el<HTMLSelectElement>('favorite-select');
    select.value = 't-1';
    select.dispatchEvent(new Event('change'));
    await done();
    await click('favorite-apply');
    expect(all('line')).toHaveLength(2);
    expect(lineInput(1, 'text').value).toBe('Paracétamol 1 g');
    expect(success).toHaveBeenCalledWith(text.favorites.applied('Angine'));

    await click('favorite-save-open');
    await fill(el<HTMLInputElement>('favorite-name'), 'Angine adulte');
    el<HTMLButtonElement>('favorite-save').click();
    await done();
    const request = backend.expectOne({ method: 'POST', url: '/api/prescription-templates' });
    expect(request.request.body.name).toBe('Angine adulte');
    expect(request.request.body.lines).toHaveLength(2);
    expect('override_justification' in request.request.body.lines[0]).toBe(false);
    request.flush({
      id: 't-2',
      name: 'Angine adulte',
      is_archived: false,
      lines: [],
      created_at: '',
      updated_at: '',
      version: 1,
    });
    await done();
    expect(success).toHaveBeenCalledWith(text.favorites.savedToast('Angine adulte'));
  });

  it('test_ef39_load_error_shows_retry', async () => {
    await setup();
    backend
      .expectOne({ method: 'GET', url: API })
      .flush({ code: 'x', message: 'x', fields: {} }, { status: 500, statusText: 'Error' });
    await done();
    expect(el('prescription-error').textContent).toContain(text.loadError);
    await click('retry');
    backend.expectOne({ method: 'GET', url: API }).flush(aPrescription());
    await done();
    backend.expectOne(`/api/patients/${PATIENT_ID}`).flush(aPatient());
    backend.expectOne(`/api/patients/${PATIENT_ID}/record`).flush(RECORD);
    await done();
    backend
      .match('/api/prescription-templates')
      .forEach((request) => request.flush({ count: 0, next: null, previous: null, results: [] }));
    await done();
    expect(el('lines-empty')).toBeTruthy();
  });

  it('test_ef39_leaving_with_unsaved_lines_asks_first', async () => {
    await open(aPrescription({ lines: [aLine()] }));
    expect(await fixture.componentInstance.canLeave()).toBe(true);
    await fill(lineInput(0, 'posology'), 'autre');
    const answer = fixture.componentInstance.canLeave();
    await done();
    expect(el('leave-body')).toBeTruthy();
    await click('leave-stay');
    expect(await answer).toBe(false);
  });
});
