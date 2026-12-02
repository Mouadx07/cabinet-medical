import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { Allergy } from '../../../core/api/models/allergy';
import { MedicalRecord } from '../../../core/api/models/medical-record';
import { VitalsSeries } from '../../../core/api/models/vitals-series';
import { settle } from '../../../core/auth/testing/auth-fakes';
import { NotificationService } from '../../../core/notifications/notification.service';
import { fr } from '../../../i18n/fr';
import { shellProviders, signIn } from '../../../shell/testing/shell-testing';
import { buttonByText, query } from '../../../testing/dom';
import { CHART_FACTORY, ChartHandle } from '../../../ui/charts/chart-engine';
import { RecordTab } from './record-tab';

const text = fr.pages.patients.record;
const EMPTY_PAGE = { count: 0, next: null, previous: null, results: [] };
const VITALS: VitalsSeries = {
  weight: [{ date: '2026-11-24T09:00:00Z', value: '82.00' }],
  bmi: [{ date: '2026-11-24T09:00:00Z', value: '26.78' }],
  blood_pressure: [
    { date: '2026-09-02T09:00:00Z', systolic: 132, diastolic: 84 },
    { date: '2026-11-24T09:00:00Z', systolic: 145, diastolic: 92 },
  ],
  glycemia: [],
};

function anAllergy(overrides: Partial<Allergy> = {}): Allergy {
  return {
    id: 'al-1',
    patient: 'p-1',
    substance: 'Pénicillines',
    dci_or_class: 'Bêta-lactamines',
    type: 'drug',
    severity: 'severe',
    reaction: 'Urticaire',
    is_archived: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    version: 3,
    ...overrides,
  };
}

function aRecord(): MedicalRecord {
  const base = { patient: 'p-1', is_archived: false, created_at: '', updated_at: '', version: 1 };
  return {
    patient_id: 'p-1',
    antecedents: {
      medical: [
        {
          ...base,
          id: 'an-1',
          type: 'medical',
          label: 'Hypertension artérielle',
          date: '2019-05-01',
        },
      ],
      surgical: [
        { ...base, id: 'an-2', type: 'surgical', label: 'Appendicectomie', is_archived: true },
      ],
      family: [],
      habit: [{ ...base, id: 'an-3', type: 'habit', label: 'Tabac sevré' }],
    },
    allergies: [anAllergy()],
    treatments: [
      {
        ...base,
        id: 'tr-1',
        medication: 'Amlodipine 5 mg',
        dosage: '1 cp le matin',
        start_date: '2026-09-02',
      },
    ],
  };
}

describe('RecordTab (EF-19 → EF-23, RG-26, RG-27)', () => {
  let backend: HttpTestingController;
  let fixture: ComponentFixture<RecordTab>;
  let root: HTMLElement;
  let success: ReturnType<typeof vi.spyOn>;
  let failure: ReturnType<typeof vi.spyOn>;
  let reload: ReturnType<typeof vi.fn<() => void>>;
  let changed: ReturnType<typeof vi.fn<(value: unknown) => void>>;

  async function done(): Promise<void> {
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function render(
    options: { record?: MedicalRecord | null; error?: boolean; editable?: boolean } = {},
  ): Promise<void> {
    const fakeChart: ChartHandle = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...shellProviders(),
        { provide: CHART_FACTORY, useValue: () => Promise.resolve(fakeChart) },
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    await signIn('MEDECIN');
    success = vi.spyOn(TestBed.inject(NotificationService), 'success');
    failure = vi.spyOn(TestBed.inject(NotificationService), 'error');
    fixture = TestBed.createComponent(RecordTab);
    fixture.componentRef.setInput('patientId', 'p-1');
    fixture.componentRef.setInput(
      'record',
      options.record === undefined ? aRecord() : options.record,
    );
    fixture.componentRef.setInput('error', options.error ?? false);
    fixture.componentRef.setInput('editable', options.editable ?? true);
    reload = vi.fn<() => void>();
    changed = vi.fn<(value: unknown) => void>();
    fixture.componentInstance.reload.subscribe(reload);
    fixture.componentInstance.entryChanged.subscribe(changed);
    root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    backend.expectOne('/api/patients/p-1/vitals').flush(VITALS);
    backend
      .expectOne((request) => request.url === '/api/patients/p-1/timeline')
      .flush({
        count: 30,
        next: '/api/patients/p-1/timeline?page=2',
        previous: null,
        results: [
          {
            kind: 'consultation',
            id: 'c-1',
            date: '2026-11-24T09:00:00Z',
            title: 'Consultation',
            detail: 'Hypertension artérielle, suivi',
          },
        ],
      });
    await done();
  }

  function type(selector: string, value: string): void {
    const input = query<HTMLInputElement | HTMLSelectElement>(root, selector);
    input.value = value;
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input'));
    input.dispatchEvent(new Event('blur'));
  }

  async function submitEntry(): Promise<void> {
    query<HTMLFormElement>(document.body, '[data-testid="entry-form"]').dispatchEvent(
      new Event('submit'),
    );
    await done();
  }

  afterEach(() => backend.verify());

  it('test_ef19_ef20_ef21_lists_by_type_without_archived_lines', async () => {
    await render();
    const antecedents = query(root, '[data-testid="antecedents"]').textContent ?? '';
    expect(antecedents).toContain('Médicaux');
    expect(antecedents).toContain('Hypertension artérielle (2019)');
    expect(antecedents).toContain('Habitudes de vie');
    expect(antecedents).not.toContain('Appendicectomie');
    expect(query(root, '[data-testid="allergy"]').textContent).toContain('Pénicillines');
    expect(query(root, '[data-testid="allergy"]').textContent).toContain('Bêta-lactamines');
    expect(query(root, '[data-testid="treatment"]').textContent).toContain('Depuis le 02/09/2026');
  });

  it('test_ef23_bp_trend_in_warning_colour_and_four_curves', async () => {
    await render();
    const value = query(root, '[data-testid="vital-trend-value"]');
    expect(value.textContent?.trim()).toBe('145/92');
    expect(value.getAttribute('data-abnormal')).toBe('true');
    const headings = [...root.querySelectorAll('mc-line-chart h3')].map((h) => h.textContent);
    expect(headings).toEqual(['Tension artérielle', 'Poids', 'IMC', 'Glycémie']);
  });

  it('test_ef22_timeline_filter_sends_the_type', async () => {
    await render();
    expect(query(root, '[data-testid="timeline-entry"]').textContent).toContain('Consultation');
    type('[data-testid="timeline-filter"]', 'vitals');
    await done();

    backend
      .expectOne(
        (request) =>
          request.url === '/api/patients/p-1/timeline' && request.params.get('type') === 'vitals',
      )
      .flush(EMPTY_PAGE);
    await done();
    expect(query(root, '[data-testid="timeline-empty"]').textContent).toContain(
      text.timeline.emptyFiltered,
    );
  });

  it('test_ef22_more_loads_the_next_page', async () => {
    await render();
    query<HTMLButtonElement>(root, '[data-testid="timeline-more"]').click();
    await done();
    backend
      .expectOne((request) => request.params.get('page') === '2')
      .flush({
        ...EMPTY_PAGE,
        results: [
          { kind: 'document', id: 'd-1', date: '2026-10-01T09:00:00Z', title: 'Bilan', detail: '' },
        ],
      });
    await done();
    expect(root.querySelectorAll('[data-testid="timeline-entry"]')).toHaveLength(2);
  });

  it('test_ef20_add_allergy_validates_then_posts', async () => {
    await render();
    query<HTMLButtonElement>(root, '[data-testid="add-allergy"]').click();
    await done();
    await submitEntry();
    backend.expectNone((request) => request.method === 'POST');
    expect(document.activeElement?.id).toBe('entry-substance');

    type('#entry-substance', ' Arachide ');
    type('#entry-type', 'food');
    type('#entry-severity', 'moderate');
    await submitEntry();

    const post = backend.expectOne({ method: 'POST', url: '/api/patients/p-1/allergies' });
    expect(post.request.body).toEqual({
      substance: 'Arachide',
      dci_or_class: '',
      type: 'food',
      severity: 'moderate',
      reaction: '',
    });
    post.flush(anAllergy({ id: 'al-2', substance: 'Arachide', severity: 'moderate' }));
    await done();

    expect(success).toHaveBeenCalledWith(text.saved.allergy('Arachide'));
    expect(changed).toHaveBeenCalledWith({
      kind: 'allergy',
      entry: expect.objectContaining({ id: 'al-2' }),
    });
  });

  it('test_rg26_edit_sends_version_and_a_stale_one_reloads', async () => {
    await render();
    buttonByText(query(root, '[data-testid="allergy"]'), text.edit).click();
    await done();
    type('#entry-reaction', 'Œdème');
    await submitEntry();

    const patch = backend.expectOne({ method: 'PATCH', url: '/api/allergies/al-1' });
    expect(patch.request.body).toMatchObject({ reaction: 'Œdème', version: 3 });
    patch.flush(
      {
        code: 'stale_version',
        message: 'Modifié entre-temps par Dr Alaoui à 10:42.',
        fields: {},
        modified_by: 'Dr Alaoui',
        modified_at: '',
      },
      { status: 409, statusText: 'Conflict' },
    );
    await done();

    expect(failure).toHaveBeenCalledWith('Modifié entre-temps par Dr Alaoui à 10:42.');
    expect(reload).toHaveBeenCalled();
    expect(document.body.querySelector('[data-testid="entry-form"]')).toBeNull();
  });

  it('test_ef21_treatment_end_before_start_is_refused', async () => {
    await render();
    query<HTMLButtonElement>(root, '[data-testid="add-treatment"]').click();
    await done();
    type('#entry-medication', 'Metformine');
    type('#entry-start_date', '2026-10-10');
    type('#entry-end_date', '2026-10-01');
    await submitEntry();

    expect(document.body.textContent).toContain(text.dialog.endBeforeStart);
    backend.expectNone((request) => request.method === 'POST');
  });

  it('test_rg27_archive_confirmation_names_the_line_then_sends_version', async () => {
    await render();
    query<HTMLButtonElement>(
      query(root, '[data-testid="allergy"]'),
      '[data-testid="entry-archive"]',
    ).click();
    await done();
    expect(query(document.body, '[data-testid="archive-body"]').textContent).toContain(
      '« Pénicillines »',
    );
    query<HTMLButtonElement>(document.body, '[data-testid="archive-confirm"]').click();
    await done();

    const archive = backend.expectOne({ method: 'POST', url: '/api/allergies/al-1/archive' });
    expect(archive.request.body).toEqual({ version: 3 });
    archive.flush(anAllergy({ is_archived: true, version: 4 }));
    await done();

    expect(success).toHaveBeenCalledWith(text.archived('Pénicillines'));
    expect(changed).toHaveBeenCalledWith({
      kind: 'allergy',
      entry: expect.objectContaining({ is_archived: true }),
    });
  });

  it('test_ef16_ef17_read_only_file_offers_no_edit', async () => {
    await render({ editable: false });
    expect(root.querySelector('[data-testid="add-allergy"]')).toBeNull();
    expect(root.querySelector('[data-testid="entry-edit"]')).toBeNull();
    expect(root.textContent).toContain(text.readOnly);
  });

  it('test_s9_4_record_error_offers_retry', async () => {
    await render({ record: null, error: true });
    expect(query(root, '[data-testid="record-error"]').textContent).toContain(text.loadError);
    buttonByText(root, text.retry).click();
    expect(reload).toHaveBeenCalled();
  });
});
