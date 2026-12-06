import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { GeneratedDocument } from '../../core/api/models/generated-document';
import { Prescription } from '../../core/api/models/prescription';
import { RoleEnum } from '../../core/api/models/role-enum';
import { settle } from '../../core/auth/testing/auth-fakes';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { query } from '../../testing/dom';
import { ConsultationDocuments } from './consultation-documents';

const text = fr.pages.prescriptions;
const CONSULTATION = 'c-1';
const DOCS_URL = `/api/consultations/${CONSULTATION}/documents`;

function aPrescription(overrides: Partial<Prescription> = {}): Prescription {
  return {
    id: 'pr-1',
    consultation: CONSULTATION,
    patient: 'p-1',
    patient_detail: {
      id: 'p-1',
      file_number: 'P-2026-00012',
      first_name: 'Youssef',
      last_name: 'Amrani',
    },
    doctor: 'user-medecin',
    doctor_name: 'Dr Karim Benali',
    status: 'validated',
    number: 'ORD-2026-00012',
    validated_at: '2026-12-04T10:00:00Z',
    cancelled_at: null,
    cancel_reason: '',
    renewed_from: null,
    lines: [],
    allergy_alerts: [],
    created_at: '2026-12-04T09:00:00Z',
    updated_at: '2026-12-04T10:00:00Z',
    version: 2,
    ...overrides,
  };
}

function aDocument(overrides: Partial<GeneratedDocument> = {}): GeneratedDocument {
  return {
    id: 'd-1',
    patient: 'p-1',
    consultation: CONSULTATION,
    type: 'certificate_sick_leave',
    status: 'active',
    title: 'Certificat d’arrêt de travail',
    number: 'CRT-2026-00003',
    file_name: 'CRT-2026-00003.pdf',
    size: 1200,
    purpose: '',
    recipient: '',
    body: '',
    leave_start: '2026-12-04',
    leave_days: 3,
    leave_end: '2026-12-06',
    author: 'user-medecin',
    author_name: 'Dr Karim Benali',
    created_at: '2026-12-04T10:30:00Z',
    version: 1,
    ...overrides,
  };
}

const page = <T>(results: T[]) => ({ count: results.length, next: null, previous: null, results });

describe('ConsultationDocuments (EF-39, EF-42, EF-43, RG-30)', () => {
  let backend: HttpTestingController;
  let success: ReturnType<typeof vi.spyOn>;
  let fixture: ComponentFixture<ConsultationDocuments>;
  let root: HTMLElement;

  async function done(): Promise<void> {
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function render(
    options: {
      role?: RoleEnum;
      author?: boolean;
      prescriptions?: Prescription[];
      documents?: GeneratedDocument[];
    } = {},
  ): Promise<void> {
    const {
      role = 'MEDECIN',
      author = true,
      prescriptions = [aPrescription()],
      documents = [aDocument()],
    } = options;
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...shellProviders()] });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn(role);
    success = vi.spyOn(TestBed.inject(NotificationService), 'success');
    fixture = TestBed.createComponent(ConsultationDocuments);
    fixture.componentRef.setInput('consultationId', CONSULTATION);
    fixture.componentRef.setInput('isAuthor', author);
    root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    if (role === 'MEDECIN') {
      backend
        .expectOne(
          (request) =>
            request.url === '/api/prescriptions' &&
            request.params.get('consultation') === CONSULTATION,
        )
        .flush(page(prescriptions));
      backend.expectOne((request) => request.url === DOCS_URL).flush(page(documents));
    }
    await done();
  }

  function el<T extends HTMLElement = HTMLElement>(testId: string): T {
    return query<T>(root, `[data-testid="${testId}"]`);
  }

  async function click(testId: string): Promise<void> {
    el<HTMLButtonElement>(testId).click();
    await done();
  }

  async function fill(testId: string, value: string): Promise<void> {
    const field = el<HTMLInputElement>(testId);
    field.value = value;
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new Event('blur'));
    await done();
  }

  async function choose(type: string): Promise<void> {
    const select = el<HTMLSelectElement>('document-type');
    select.value = type;
    select.dispatchEvent(new Event('change'));
    await done();
  }

  async function submit(): Promise<void> {
    el<HTMLFormElement>('document-form').dispatchEvent(new Event('submit'));
    await done();
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    backend.verify();
  });

  it('test_ef43_rg30_section_is_not_rendered_without_the_clinical_right', async () => {
    await render({ role: 'SECRETAIRE' });
    expect(root.querySelector('[data-testid="consultation-documents"]')).toBeNull();
    backend.expectNone('/api/prescriptions');
  });

  it('test_ef39_lists_the_prescriptions_with_number_status_and_link', async () => {
    await render({
      prescriptions: [
        aPrescription(),
        aPrescription({ id: 'pr-2', status: 'draft', number: null }),
      ],
    });
    const table = el('consultation-prescriptions');
    expect(table.textContent).toContain('ORD-2026-00012');
    expect(table.textContent).toContain(text.statuses.validated);
    expect(table.textContent).toContain(text.section.draftNumber);
    expect(el('consultation-generated-documents').textContent).toContain('CRT-2026-00003');
  });

  it('test_ef42_empty_states_name_the_next_step', async () => {
    await render({ prescriptions: [], documents: [] });
    expect(el('consultation-prescriptions').textContent).toContain(text.section.prescriptionsEmpty);
    expect(el('consultation-generated-documents').textContent).toContain(
      text.section.documentsEmpty,
    );
  });

  it('test_ef42_non_author_sees_the_documents_but_cannot_write_one', async () => {
    await render({ author: false });
    expect(root.querySelector('[data-testid="document-write"]')).toBeNull();
    expect(el('consultation-generated-documents').textContent).toContain('CRT-2026-00003');
  });

  it('test_ef42_aptitude_requires_the_activity', async () => {
    await render();
    await click('document-write');
    await submit();
    backend.expectNone(DOCS_URL);
    expect(el('document-purpose').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(el('document-purpose'));
  });

  it('test_ef42_sick_leave_requires_the_first_day_and_1_to_365_days', async () => {
    await render();
    await click('document-write');
    await choose('certificate_sick_leave');
    await fill('document-leave-days', '400');
    await submit();
    backend.expectNone({ method: 'POST', url: DOCS_URL });
    expect(root.textContent).toContain(text.documents.leaveDaysRange);
    expect(el('document-leave-start').getAttribute('aria-invalid')).toBe('true');
  });

  it('test_ef42_letter_requires_recipient_and_body', async () => {
    await render();
    await click('document-write');
    await choose('referral_letter');
    await submit();
    backend.expectNone({ method: 'POST', url: DOCS_URL });
    expect(el('document-recipient').getAttribute('aria-invalid')).toBe('true');
    expect(el('document-body').getAttribute('aria-invalid')).toBe('true');
  });

  it('test_ef42_issues_a_sick_leave_certificate_then_previews_it', async () => {
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }),
    );
    await render({ documents: [] });
    await click('document-write');
    await choose('certificate_sick_leave');
    await fill('document-leave-start', '2026-12-04');
    await fill('document-leave-days', '3');
    await submit();
    const request = backend.expectOne({ method: 'POST', url: DOCS_URL });
    expect(request.request.body).toEqual({
      type: 'certificate_sick_leave',
      leave_start: '2026-12-04',
      leave_days: 3,
      body: '',
    });
    request.flush(aDocument());
    await done();
    expect(success).toHaveBeenCalledWith(
      text.documents.issued('Certificat d’arrêt de travail CRT-2026-00003'),
    );
    backend.expectOne((r) => r.url === DOCS_URL && r.method === 'GET').flush(page([aDocument()]));
    backend
      .expectOne('/api/documents/d-1/pdf')
      .flush(new Blob(['%PDF'], { type: 'application/pdf' }));
    await done();
    expect(el('pdf-frame')).toBeTruthy();
  });

  it('test_ef43_download_of_a_document_fetches_its_pdf', async () => {
    const createUrl = vi.fn(() => 'blob:x');
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }),
    );
    await render();
    const download = Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) =>
        button.getAttribute('aria-label') ===
        text.section.downloadNamed('Certificat d’arrêt de travail CRT-2026-00003'),
    );
    download?.click();
    await done();
    backend
      .expectOne('/api/documents/d-1/pdf')
      .flush(new Blob(['%PDF'], { type: 'application/pdf' }));
    await done();
    expect(createUrl).toHaveBeenCalled();
    expect(success).toHaveBeenCalledWith(text.pdf.downloaded('CRT-2026-00003.pdf'));
  });
});
