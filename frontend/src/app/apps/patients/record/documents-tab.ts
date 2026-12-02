import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';

import {
  Api,
  attachmentsCreate,
  attachmentsList,
  documentsDownload,
  documentsDownloadLink,
} from '../../../core/api';
import { Document } from '../../../core/api/models/document';
import { asApiError } from '../../../core/http/api-error';
import { silentErrors } from '../../../core/http/http-context';
import { NotificationService } from '../../../core/notifications/notification.service';
import { fr } from '../../../i18n/fr';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../../ui/buttons/button-classes';
import { ModalDialog } from '../../../ui/dialog/modal-dialog';
import { FormField, INPUT_CLASS, describedBy } from '../../../ui/forms/form-field';
import { ListView, RowAction, RowActionEvent } from '../../../ui/list-view/list-view';
import { ListColumn } from '../../../ui/list-view/list-view.model';
import { ATTACHMENT_ACCEPT, attachmentError, fileSize, saveBlob } from './patient-record.model';
import { PagedList } from './paged-list';

const text = fr.pages.patients.record.documents;
const TITLE_MAX = 150;

const COLUMNS: readonly ListColumn<Document>[] = [
  { key: 'title', label: text.columns.title },
  { key: 'media_type', label: text.columns.type, value: (row) => text.formats[row.media_type] },
  { key: 'size', label: text.columns.size, value: (row) => fileSize(row.size), muted: true },
  { key: 'created_at', label: text.columns.date, type: 'datetime' },
  { key: 'author_name', label: text.columns.author },
];

interface Preview {
  readonly document: Document;
  readonly blob: Blob | null;
  readonly objectUrl: string | null;
  readonly frameUrl: SafeResourceUrl | null;
  readonly error: boolean;
}

/** Signed link token (EF-24): the API gives a relative URL carrying `token`. */
function tokenOf(url: string): string {
  return new URL(url, 'http://localhost').searchParams.get('token') ?? '';
}

/**
 * « Documents » tab of the patient form, doctor only (RG-30): the attachments (EF-24), an
 * upload checked before sending (PDF, JPG or PNG of 10 Mo at most — the API checks the real
 * type again), a preview and a download through a signed link valid 5 minutes.
 */
@Component({
  selector: 'mc-documents-tab',
  imports: [FormField, ListView, ModalDialog, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-4' },
  template: `
    @if (editable()) {
      <form
        class="flex flex-col gap-3 rounded-card bg-surface-muted px-4 py-3.5"
        novalidate
        data-testid="upload-form"
        (submit)="$event.preventDefault(); upload()"
      >
        <h3 class="text-14 font-bold">{{ text.uploadHeading }}</h3>
        <div class="grid gap-3 md:grid-cols-2">
          <mc-form-field
            fieldId="attachment-file"
            [label]="text.file"
            [hint]="text.fileHint"
            [error]="fileError()"
          >
            <input
              #fileInput
              id="attachment-file"
              type="file"
              data-testid="attachment-file"
              [accept]="accept"
              class="block w-full text-sm text-text file:me-3 file:rounded-control file:border file:border-border-strong file:bg-surface file:px-3 file:py-2 file:text-sm file:font-medium file:text-text"
              [attr.aria-invalid]="!!fileError()"
              [attr.aria-describedby]="describedBy('attachment-file', true, fileError())"
              (change)="onFile($event)"
            />
          </mc-form-field>
          <mc-form-field
            fieldId="attachment-title"
            [label]="text.title"
            [hint]="text.titleHint"
            [error]="titleError()"
          >
            <input
              id="attachment-title"
              type="text"
              autocomplete="off"
              data-testid="attachment-title"
              [maxLength]="titleMax"
              [class]="inputClass"
              [formControl]="title"
              [attr.aria-invalid]="!!titleError()"
              [attr.aria-describedby]="describedBy('attachment-title', true, titleError())"
            />
          </mc-form-field>
        </div>
        <button
          type="submit"
          class="self-start"
          [class]="primaryClass"
          [disabled]="uploading()"
          data-testid="attachment-upload"
        >
          @if (uploading()) {
            <span [class]="spinnerClass" aria-hidden="true"></span>{{ text.uploading }}
          } @else {
            {{ text.upload }}
          }
        </button>
      </form>
    }

    <mc-list-view
      data-testid="documents-list"
      [caption]="text.caption"
      [columns]="columns"
      [rows]="list.rows()"
      [rowId]="rowId"
      [rowLabel]="rowLabel"
      [rowActions]="rowActions"
      [loading]="list.loading()"
      [error]="list.error()"
      [errorTitle]="text.loadError"
      [emptyTitle]="text.emptyTitle"
      [emptyBody]="text.emptyBody"
      (retry)="list.load()"
      (rowAction)="onRowAction($event)"
    />
    @if (list.hasMore() && !list.loading()) {
      <button type="button" class="self-start" [class]="secondaryClass" (click)="list.load(true)">
        {{ more }}
      </button>
    }

    <mc-modal-dialog
      [open]="preview() !== null"
      [heading]="previewHeading()"
      [wide]="true"
      [dismissible]="true"
      (dismissed)="closePreview()"
    >
      @if (preview(); as current) {
        <div class="flex flex-col gap-3" data-testid="preview">
          @if (current.error) {
            <div role="alert" class="flex flex-wrap items-center gap-3" data-testid="preview-error">
              <p class="text-sm text-text">{{ text.previewError }}</p>
              <button
                type="button"
                [class]="secondaryClass"
                data-testid="preview-retry"
                (click)="retryPreview(current.document)"
              >
                {{ text.retryPreview }}
              </button>
            </div>
          } @else if (!current.objectUrl) {
            <span class="block h-64 animate-pulse rounded-card bg-surface-muted"></span>
          } @else if (current.frameUrl) {
            <iframe
              data-testid="preview-frame"
              [src]="current.frameUrl"
              [title]="current.document.title"
              class="h-[65vh] w-full rounded-card border border-border"
            ></iframe>
          } @else {
            <img
              data-testid="preview-image"
              [src]="current.objectUrl"
              [alt]="current.document.title"
              class="max-h-[65vh] w-full rounded-card border border-border object-contain"
            />
          }
          <div class="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              [class]="secondaryClass"
              data-testid="preview-download"
              [disabled]="!current.objectUrl"
              (click)="saveCurrent()"
            >
              {{ text.download }}
            </button>
            <button type="button" cdkFocusInitial [class]="primaryClass" (click)="closePreview()">
              {{ text.close }}
            </button>
          </div>
        </div>
      }
    </mc-modal-dialog>
  `,
})
export class DocumentsTab {
  readonly patientId = input.required<string>();
  /** Active file: attachments can be added (EF-16, EF-17). */
  readonly editable = input(false);
  /** An attachment was added (the page refreshes its counters). */
  readonly changed = output();

  protected readonly text = text;
  protected readonly more = fr.pages.patients.record.more;
  protected readonly columns = COLUMNS;
  protected readonly accept = ATTACHMENT_ACCEPT;
  protected readonly titleMax = TITLE_MAX;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly rowId = (row: Document): string => row.id;
  protected readonly rowLabel = (row: Document): string => row.title;
  protected readonly rowActions: readonly RowAction<Document>[] = [
    { id: 'preview', label: text.preview, ariaLabel: (row) => text.previewNamed(row.title) },
    { id: 'download', label: text.download, ariaLabel: (row) => text.downloadNamed(row.title) },
  ];

  private readonly api = inject(Api);
  private readonly notifications = inject(NotificationService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');

  protected readonly list = new PagedList<Document>((page) =>
    this.api.invoke(attachmentsList, { patient_id: this.patientId(), page }, silentErrors()),
  );

  protected readonly title = new FormControl('', {
    nonNullable: true,
    validators: [Validators.maxLength(TITLE_MAX)],
  });
  private readonly file = signal<File | null>(null);
  private readonly fileTouched = signal(false);
  private readonly serverFileError = signal<string | null>(null);
  protected readonly serverTitleError = signal<string | null>(null);
  protected readonly uploading = signal(false);

  /** Client check first (EF-24); then what the server said about the file. */
  protected readonly fileError = computed(() => {
    const file = this.file();
    if (!this.fileTouched()) return null;
    if (!file) return text.chooseFile;
    return attachmentError(file) ?? this.serverFileError();
  });
  protected readonly titleError = computed(() => this.serverTitleError());

  protected readonly preview = signal<Preview | null>(null);
  protected readonly previewHeading = computed(() => {
    const current = this.preview();
    return current ? text.previewNamed(current.document.title) : '';
  });
  private previewToken = 0;

  constructor() {
    effect(() => {
      this.patientId();
      untracked(() => void this.list.load());
    });
    inject(DestroyRef).onDestroy(() => this.revoke());
  }

  protected onFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.file.set(input.files?.[0] ?? null);
    this.fileTouched.set(true);
    this.serverFileError.set(null);
  }

  /** Upload (EF-24): nothing is sent when the client check fails. */
  protected async upload(): Promise<void> {
    if (this.uploading()) return;
    this.fileTouched.set(true);
    this.serverTitleError.set(null);
    const file = this.file();
    if (!file || this.fileError() || this.title.invalid) {
      this.fileInput()?.nativeElement.focus();
      return;
    }
    this.uploading.set(true);
    try {
      const title = this.title.value.trim();
      const saved = await this.api.invoke(
        attachmentsCreate,
        { patient_id: this.patientId(), body: title ? { file, title } : { file } },
        silentErrors(),
      );
      this.notifications.success(text.uploaded(saved.title));
      this.resetForm();
      this.changed.emit();
      void this.list.load();
    } catch (error: unknown) {
      const apiError = asApiError(error);
      if (apiError.status === 401) return;
      const fields = apiError.fields;
      if (fields['title']?.length) this.serverTitleError.set(fields['title'].join(' '));
      if (fields['file']?.length || !fields['title']?.length) {
        this.serverFileError.set(fields['file']?.join(' ') || apiError.message);
        this.fileInput()?.nativeElement.focus();
      }
    } finally {
      this.uploading.set(false);
    }
  }

  private resetForm(): void {
    this.title.reset('');
    this.file.set(null);
    this.fileTouched.set(false);
    this.serverFileError.set(null);
    const input = this.fileInput()?.nativeElement;
    if (input) input.value = '';
  }

  protected onRowAction(event: RowActionEvent<Document>): void {
    if (event.action === 'preview') void this.openPreview(event.row);
    else void this.download(event.row);
  }

  /** The file through its signed link (EF-24): link first, then the bytes. */
  private async fetchFile(document: Document): Promise<Blob> {
    const link = await this.api.invoke(
      documentsDownloadLink,
      { document_id: document.id },
      silentErrors(),
    );
    return this.api.invoke(
      documentsDownload,
      { document_id: document.id, token: tokenOf(link.url) },
      silentErrors(),
    );
  }

  private async openPreview(document: Document): Promise<void> {
    this.revoke();
    const token = ++this.previewToken;
    this.preview.set({ document, blob: null, objectUrl: null, frameUrl: null, error: false });
    try {
      const blob = await this.fetchFile(document);
      if (token !== this.previewToken || !this.preview()) return;
      const typed = new Blob([blob], { type: document.media_type }); // as checked by the API
      const objectUrl = URL.createObjectURL(typed);
      const frameUrl =
        document.media_type === 'application/pdf'
          ? this.sanitizer.bypassSecurityTrustResourceUrl(objectUrl)
          : null;
      this.preview.set({ document, blob: typed, objectUrl, frameUrl, error: false });
    } catch (error: unknown) {
      if (token === this.previewToken && asApiError(error).status !== 401 && this.preview()) {
        this.preview.set({ document, blob: null, objectUrl: null, frameUrl: null, error: true });
      }
    }
  }

  protected retryPreview(document: Document): void {
    void this.openPreview(document);
  }

  protected closePreview(): void {
    this.previewToken++;
    this.revoke();
    this.preview.set(null);
  }

  protected saveCurrent(): void {
    const current = this.preview();
    if (current?.blob) saveBlob(current.blob, current.document.file_name);
  }

  private async download(document: Document): Promise<void> {
    try {
      saveBlob(await this.fetchFile(document), document.file_name);
    } catch (error: unknown) {
      const apiError = asApiError(error);
      if (apiError.status !== 401) this.notifications.error(text.downloadError);
    }
  }

  /** The object URL of the preview lives only while the preview is open. */
  private revoke(): void {
    const url = this.preview()?.objectUrl;
    if (url) URL.revokeObjectURL(url);
  }
}
