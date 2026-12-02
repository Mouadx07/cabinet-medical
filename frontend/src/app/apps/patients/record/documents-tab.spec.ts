import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { Document } from '../../../core/api/models/document';
import { settle } from '../../../core/auth/testing/auth-fakes';
import { NotificationService } from '../../../core/notifications/notification.service';
import { fr } from '../../../i18n/fr';
import { shellProviders, signIn } from '../../../shell/testing/shell-testing';
import { query } from '../../../testing/dom';
import { DocumentsTab } from './documents-tab';

const text = fr.pages.patients.record.documents;
const MB = 1024 * 1024;
const LIST_URL = '/api/patients/p-1/attachments';

function aDocument(overrides: Partial<Document> = {}): Document {
  return {
    id: 'd-1',
    patient: 'p-1',
    type: 'attachment',
    status: 'active',
    title: 'Bilan sanguin',
    file_name: 'bilan.pdf',
    media_type: 'application/pdf',
    size: 2 * MB,
    author: 'u-1',
    author_name: 'Dr Karim Benali',
    created_at: '2026-11-20T10:00:00Z',
    version: 1,
    ...overrides,
  };
}

/** A File of `size` bytes without allocating them. */
function bigFile(name: string, size: number, type: string): File {
  const file = new File(['%PDF-1.7'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

describe('DocumentsTab (EF-24, RG-30)', () => {
  let backend: HttpTestingController;
  let fixture: ComponentFixture<DocumentsTab>;
  let root: HTMLElement;
  let success: ReturnType<typeof vi.spyOn>;
  let failure: ReturnType<typeof vi.spyOn>;

  async function done(): Promise<void> {
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function render(documents: Document[] = [aDocument()], editable = true): Promise<void> {
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...shellProviders()] });
    backend = TestBed.inject(HttpTestingController);
    await signIn('MEDECIN');
    success = vi.spyOn(TestBed.inject(NotificationService), 'success');
    failure = vi.spyOn(TestBed.inject(NotificationService), 'error');
    fixture = TestBed.createComponent(DocumentsTab);
    fixture.componentRef.setInput('patientId', 'p-1');
    fixture.componentRef.setInput('editable', editable);
    root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    backend
      .expectOne((request) => request.url === LIST_URL)
      .flush({ count: documents.length, next: null, previous: null, results: documents });
    await done();
  }

  function choose(file: File): void {
    const input = query<HTMLInputElement>(root, '[data-testid="attachment-file"]');
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
  }

  async function submit(): Promise<void> {
    query<HTMLFormElement>(root, '[data-testid="upload-form"]').dispatchEvent(new Event('submit'));
    await done();
  }

  afterEach(() => backend.verify());

  it('test_ef24_lists_the_attachments', async () => {
    await render();
    const row = query(root, '[data-testid="row"]');
    expect(row.textContent).toContain('Bilan sanguin');
    expect(row.textContent).toContain('PDF');
    expect(row.textContent).toContain('2 Mo');
  });

  it('test_ef24_upload_rejects_11_mb_file_client_side', async () => {
    await render();
    choose(bigFile('scanner.pdf', 11 * MB, 'application/pdf'));
    await submit();

    expect(root.textContent).toContain(text.tooLarge);
    expect(query(root, '#attachment-file').getAttribute('aria-invalid')).toBe('true');
    backend.expectNone((request) => request.method === 'POST');
  });

  it('test_ef24_no_file_chosen_is_said_under_the_field', async () => {
    await render();
    await submit();
    expect(root.textContent).toContain(text.chooseFile);
    backend.expectNone((request) => request.method === 'POST');
  });

  it('test_ef24_upload_sends_the_file_and_refreshes_the_list', async () => {
    await render([]);
    const changed = vi.fn<() => void>();
    fixture.componentInstance.changed.subscribe(changed);
    choose(bigFile('bilan.pdf', 1000, 'application/pdf'));
    query<HTMLInputElement>(root, '[data-testid="attachment-title"]').value = 'Bilan';
    query<HTMLInputElement>(root, '[data-testid="attachment-title"]').dispatchEvent(
      new Event('input'),
    );
    await submit();

    const upload = backend.expectOne({ method: 'POST', url: LIST_URL });
    const body = upload.request.body as FormData;
    expect((body.get('file') as File).name).toBe('bilan.pdf');
    expect(body.get('title')).toBe('Bilan');
    expect(query<HTMLButtonElement>(root, '[data-testid="attachment-upload"]').disabled).toBe(true);
    upload.flush(aDocument({ title: 'Bilan' }));
    await done();

    expect(success).toHaveBeenCalledWith(text.uploaded('Bilan'));
    expect(changed).toHaveBeenCalled();
    backend
      .expectOne((request) => request.url === LIST_URL && request.method === 'GET')
      .flush({ count: 1, next: null, previous: null, results: [aDocument({ title: 'Bilan' })] });
    await done();
  });

  it('test_ef24_server_rejection_shows_under_the_file_field', async () => {
    await render([]);
    choose(bigFile('faux.pdf', 1000, 'application/pdf'));
    await submit();

    backend.expectOne({ method: 'POST', url: LIST_URL }).flush(
      {
        code: 'validation_error',
        message: 'Données invalides.',
        fields: { file: ['Le contenu du fichier ne correspond pas à son extension.'] },
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await done();

    expect(root.textContent).toContain('Le contenu du fichier ne correspond pas à son extension.');
    expect(success).not.toHaveBeenCalled();
  });

  it('test_ef16_ef17_read_only_file_has_no_upload', async () => {
    await render([aDocument()], false);
    expect(root.querySelector('[data-testid="upload-form"]')).toBeNull();
  });

  it('test_ef24_preview_goes_through_the_signed_link', async () => {
    const createUrl = vi.fn(() => 'blob:preview');
    const revoke = vi.fn();
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revoke }),
    );
    await render();
    query<HTMLButtonElement>(root, '[data-action="preview"]').click();
    await done();

    backend
      .expectOne('/api/documents/d-1/download-link')
      .flush({ url: '/api/documents/d-1/download?token=signed', expires_at: '' });
    await done();
    const download = backend.expectOne(
      (request) =>
        request.url === '/api/documents/d-1/download' && request.params.get('token') === 'signed',
    );
    download.flush(new Blob(['%PDF'], { type: 'application/pdf' }));
    await done();

    expect(root.querySelector('[data-testid="preview-frame"]')).not.toBeNull();
    expect(createUrl).toHaveBeenCalled();

    fixture.componentInstance['closePreview']();
    await done();
    expect(revoke).toHaveBeenCalledWith('blob:preview');
    vi.unstubAllGlobals();
  });

  it('test_ef24_expired_or_refused_link_shows_an_error_in_the_preview', async () => {
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:retry'), revokeObjectURL: vi.fn() }),
    );
    await render([aDocument({ media_type: 'image/png', file_name: 'radio.png' })]);
    query<HTMLButtonElement>(root, '[data-action="preview"]').click();
    await done();
    backend
      .expectOne('/api/documents/d-1/download-link')
      .flush(
        { code: 'forbidden', message: 'Lien expiré.', fields: {} },
        { status: 403, statusText: 'Forbidden' },
      );
    await done();
    expect(query(root, '[data-testid="preview-error"]').textContent).toContain(text.previewError);
    expect(failure).not.toHaveBeenCalled();

    // « Réessayer » asks for a new signed link.
    query<HTMLButtonElement>(document.body, '[data-testid="preview-retry"]').click();
    await done();
    backend
      .expectOne('/api/documents/d-1/download-link')
      .flush({ url: '/api/documents/d-1/download?token=again', expires_at: '' });
    await done();
    backend
      .expectOne((request) => request.params.get('token') === 'again')
      .flush(new Blob(['png'], { type: 'image/png' }));
    await done();
    expect(root.querySelector('[data-testid="preview-image"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="preview-error"]')).toBeNull();
    vi.unstubAllGlobals();
  });
});
