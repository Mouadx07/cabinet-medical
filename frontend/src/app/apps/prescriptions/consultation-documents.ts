import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';

import {
  Api,
  consultationDocumentsCreate,
  consultationDocumentsList,
  documentsPdf,
  prescriptionsList,
} from '../../core/api';
import { DocumentIssueTypeEnum } from '../../core/api/models/document-issue-type-enum';
import { GeneratedDocument } from '../../core/api/models/generated-document';
import { Prescription } from '../../core/api/models/prescription';
import { AuthService } from '../../core/auth/auth.service';
import { hasRole } from '../../core/auth/roles';
import { asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../ui/buttons/button-classes';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import { FormField, INPUT_CLASS, controlError, describedBy } from '../../ui/forms/form-field';
import { ListView, RowAction, RowActionEvent } from '../../ui/list-view/list-view';
import { ListColumn } from '../../ui/list-view/list-view.model';
import { PagedList } from '../patients/record/paged-list';
import { saveBlob } from '../patients/record/patient-record.model';
import { PdfPreviewDialog, PdfRequest } from './pdf-preview-dialog';
import {
  DOCUMENT_TYPES,
  DocumentFormValue,
  MAX_SICK_LEAVE_DAYS,
  PRESCRIPTION_STATUSES,
  documentRequest,
  integerRange,
  prescriptionUrl,
  requiredDocumentFields,
} from './prescriptions.model';

const text = fr.pages.prescriptions;
const section = text.section;
const docs = text.documents;

type DocumentField = Exclude<keyof DocumentFormValue, 'type'>;

const PRESCRIPTION_COLUMNS: readonly ListColumn<Prescription>[] = [
  {
    key: 'number',
    label: section.columns.number,
    value: (row) => row.number ?? section.draftNumber,
  },
  { key: 'created_at', label: section.columns.date, type: 'date' },
  { key: 'status', label: section.columns.status, type: 'status', statuses: PRESCRIPTION_STATUSES },
  { key: 'lines', label: section.columns.lines, type: 'number', value: (row) => row.lines.length },
];

const DOCUMENT_COLUMNS: readonly ListColumn<GeneratedDocument>[] = [
  { key: 'title', label: section.columns.title },
  { key: 'number', label: section.columns.number, muted: true },
  { key: 'created_at', label: section.columns.date, type: 'date' },
  { key: 'author_name', label: section.columns.author },
];

const FIELD_LABELS: Readonly<Record<DocumentField, string>> = {
  purpose: docs.purpose,
  leaveStart: docs.leaveStart,
  leaveDays: docs.leaveDays,
  recipient: docs.recipient,
  body: docs.letterBody,
};

const SERVER_FIELDS: Readonly<Record<string, DocumentField>> = {
  purpose: 'purpose',
  leave_start: 'leaveStart',
  leave_days: 'leaveDays',
  recipient: 'recipient',
  body: 'body',
};

/**
 * « Ordonnances et documents » of a consultation (EF-39, EF-42, EF-43), doctor only (RG-30):
 * its prescriptions (opened in their form) and its certificates and letters (preview and
 * download, each print audited). The consultation's author issues a document from a
 * template: aptitude (activity), sick leave (first day, 1–365 days) or referral letter
 * (recipient, clinical summary).
 */
@Component({
  selector: 'mc-consultation-documents',
  imports: [FormField, ListView, ModalDialog, PdfPreviewDialog, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (isDoctor()) {
      <section
        data-testid="consultation-documents"
        aria-labelledby="documents-heading"
        class="flex flex-col gap-4 rounded-panel border border-border bg-surface px-5 py-4"
      >
        <div class="flex flex-wrap items-center gap-3">
          <h2 id="documents-heading" class="text-15 font-bold">{{ section.heading }}</h2>
          @if (isAuthor()) {
            <button
              type="button"
              data-testid="document-write"
              class="ms-auto"
              [class]="secondaryClass"
              (click)="openIssue()"
            >
              {{ docs.write }}
            </button>
          }
        </div>
        <mc-list-view
          data-testid="consultation-prescriptions"
          [caption]="section.prescriptionsCaption"
          [columns]="prescriptionColumns"
          [rows]="prescriptions.rows()"
          [rowId]="rowId"
          [rowLabel]="prescriptionLabel"
          [rowLink]="prescriptionLink"
          [loading]="prescriptions.loading()"
          [error]="prescriptions.error()"
          [errorTitle]="section.prescriptionsError"
          [emptyTitle]="section.prescriptionsEmpty"
          [emptyBody]="section.prescriptionsEmptyBody"
          (retry)="prescriptions.load()"
        />
        @if (prescriptions.hasMore() && !prescriptions.loading()) {
          <button
            type="button"
            class="self-start"
            [class]="secondaryClass"
            (click)="prescriptions.load(true)"
          >
            {{ more }}
          </button>
        }
        <mc-list-view
          data-testid="consultation-generated-documents"
          [caption]="section.documentsCaption"
          [columns]="documentColumns"
          [rows]="documents.rows()"
          [rowId]="rowId"
          [rowLabel]="documentLabel"
          [rowActions]="documentActions"
          [loading]="documents.loading()"
          [error]="documents.error()"
          [errorTitle]="section.documentsError"
          [emptyTitle]="section.documentsEmpty"
          [emptyBody]="isAuthor() ? section.documentsEmptyBody : ''"
          (retry)="documents.load()"
          (rowAction)="onDocumentAction($event)"
        />
        @if (documents.hasMore() && !documents.loading()) {
          <button
            type="button"
            class="self-start"
            [class]="secondaryClass"
            (click)="documents.load(true)"
          >
            {{ more }}
          </button>
        }
      </section>

      <mc-modal-dialog
        [open]="issueOpen()"
        [heading]="docs.heading"
        [wide]="true"
        [dismissible]="!issuing()"
        (dismissed)="issueOpen.set(false)"
      >
        <p body>{{ docs.body }}</p>
        <form
          novalidate
          data-testid="document-form"
          class="grid gap-x-4 gap-y-3 md:grid-cols-2"
          [formGroup]="form"
          (submit)="$event.preventDefault(); issue()"
        >
          <mc-form-field class="md:col-span-2" fieldId="document-type" [label]="docs.type">
            <select
              id="document-type"
              data-testid="document-type"
              formControlName="type"
              [class]="inputClass"
              (change)="changed()"
            >
              @for (type of types; track type) {
                <option [value]="type">{{ docs.types[type] }}</option>
              }
            </select>
          </mc-form-field>
          @switch (type()) {
            @case ('certificate_aptitude') {
              <mc-form-field
                class="md:col-span-2"
                fieldId="document-purpose"
                [label]="labels.purpose"
                [hint]="docs.purposeHint"
                [error]="errorOf('purpose')"
              >
                <input
                  id="document-purpose"
                  type="text"
                  maxlength="150"
                  autocomplete="off"
                  data-testid="document-purpose"
                  formControlName="purpose"
                  [class]="inputClass"
                  [attr.aria-invalid]="!!errorOf('purpose')"
                  [attr.aria-describedby]="describe('purpose', true)"
                  (input)="changed()"
                  (blur)="touch('purpose')"
                />
              </mc-form-field>
            }
            @case ('certificate_sick_leave') {
              <mc-form-field
                fieldId="document-leaveStart"
                [label]="labels.leaveStart"
                [error]="errorOf('leaveStart')"
              >
                <input
                  id="document-leaveStart"
                  type="date"
                  data-testid="document-leave-start"
                  formControlName="leaveStart"
                  [class]="inputClass"
                  [attr.aria-invalid]="!!errorOf('leaveStart')"
                  [attr.aria-describedby]="describe('leaveStart', false)"
                  (input)="changed()"
                  (blur)="touch('leaveStart')"
                />
              </mc-form-field>
              <mc-form-field
                fieldId="document-leaveDays"
                [label]="labels.leaveDays"
                [error]="errorOf('leaveDays')"
              >
                <input
                  id="document-leaveDays"
                  type="text"
                  inputmode="numeric"
                  maxlength="3"
                  autocomplete="off"
                  data-testid="document-leave-days"
                  formControlName="leaveDays"
                  [class]="inputClass"
                  [attr.aria-invalid]="!!errorOf('leaveDays')"
                  [attr.aria-describedby]="describe('leaveDays', false)"
                  (input)="changed()"
                  (blur)="touch('leaveDays')"
                />
              </mc-form-field>
            }
            @case ('referral_letter') {
              <mc-form-field
                class="md:col-span-2"
                fieldId="document-recipient"
                [label]="labels.recipient"
                [hint]="docs.recipientHint"
                [error]="errorOf('recipient')"
              >
                <input
                  id="document-recipient"
                  type="text"
                  maxlength="150"
                  autocomplete="off"
                  data-testid="document-recipient"
                  formControlName="recipient"
                  [class]="inputClass"
                  [attr.aria-invalid]="!!errorOf('recipient')"
                  [attr.aria-describedby]="describe('recipient', true)"
                  (input)="changed()"
                  (blur)="touch('recipient')"
                />
              </mc-form-field>
            }
          }
          <mc-form-field
            class="md:col-span-2"
            fieldId="document-body"
            [label]="type() === 'referral_letter' ? labels.body : docs.remark"
            [error]="errorOf('body')"
          >
            <textarea
              id="document-body"
              rows="4"
              maxlength="2000"
              data-testid="document-body"
              formControlName="body"
              class="block w-full resize-y rounded-control border border-border-strong bg-surface px-3 py-2 text-sm text-text aria-[invalid=true]:border-danger"
              [attr.aria-invalid]="!!errorOf('body')"
              [attr.aria-describedby]="describe('body', false)"
              (input)="changed()"
              (blur)="touch('body')"
            ></textarea>
          </mc-form-field>
          <div class="flex flex-wrap justify-end gap-2 md:col-span-2">
            <button
              type="button"
              [class]="secondaryClass"
              [disabled]="issuing()"
              (click)="issueOpen.set(false)"
            >
              {{ docs.cancel }}
            </button>
            <button
              type="submit"
              data-testid="document-issue"
              [class]="primaryClass"
              [disabled]="issuing()"
            >
              @if (issuing()) {
                <span [class]="spinnerClass" aria-hidden="true"></span>{{ docs.issuing }}
              } @else {
                {{ docs.issue }}
              }
            </button>
          </div>
        </form>
      </mc-modal-dialog>

      <mc-pdf-preview-dialog [request]="pdf()" (closed)="pdf.set(null)" />
    }
  `,
})
export class ConsultationDocuments {
  readonly consultationId = input.required<string>();
  /** The current user wrote the consultation (§3.2 « Auteur »): may issue documents. */
  readonly isAuthor = input(false);

  protected readonly section = section;
  protected readonly docs = docs;
  protected readonly labels = FIELD_LABELS;
  protected readonly types = DOCUMENT_TYPES;
  protected readonly more = fr.pages.patients.record.more;
  protected readonly prescriptionColumns = PRESCRIPTION_COLUMNS;
  protected readonly documentColumns = DOCUMENT_COLUMNS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly rowId = (row: { id: string }): string => row.id;
  protected readonly prescriptionLabel = (row: Prescription): string =>
    row.number ? text.numbered(row.number) : text.draftTitle;
  protected readonly prescriptionLink = (row: Prescription): string => prescriptionUrl(row.id);
  protected readonly documentLabel = (row: GeneratedDocument): string =>
    row.number ? `${row.title} ${row.number}` : row.title;
  protected readonly documentActions: readonly RowAction<GeneratedDocument>[] = [
    {
      id: 'preview',
      label: text.pdf.preview,
      ariaLabel: (row) => section.previewNamed(this.documentLabel(row)),
    },
    {
      id: 'download',
      label: text.pdf.download,
      ariaLabel: (row) => section.downloadNamed(this.documentLabel(row)),
    },
  ];

  private readonly api = inject(Api);
  private readonly auth = inject(AuthService);
  private readonly notifications = inject(NotificationService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  /** Clinical documents are the doctor's only (RG-30, EF-43). */
  protected readonly isDoctor = computed(() => hasRole(this.auth.user()?.roles, 'MEDECIN'));
  protected readonly prescriptions = new PagedList<Prescription>((page) =>
    this.api.invoke(
      prescriptionsList,
      { consultation: this.consultationId(), page },
      silentErrors(),
    ),
  );
  protected readonly documents = new PagedList<GeneratedDocument>((page) =>
    this.api.invoke(
      consultationDocumentsList,
      { consultation_id: this.consultationId(), page },
      silentErrors(),
    ),
  );

  readonly form = new FormGroup({
    type: new FormControl<DocumentIssueTypeEnum>('certificate_aptitude', { nonNullable: true }),
    purpose: new FormControl('', { nonNullable: true }),
    leaveStart: new FormControl('', { nonNullable: true }),
    leaveDays: new FormControl('', {
      nonNullable: true,
      validators: [integerRange(1, MAX_SICK_LEAVE_DAYS, docs.leaveDaysRange)],
    }),
    recipient: new FormControl('', { nonNullable: true }),
    body: new FormControl('', { nonNullable: true }),
  });
  protected readonly issueOpen = signal(false);
  protected readonly issuing = signal(false);
  protected readonly pdf = signal<PdfRequest | null>(null);
  private readonly revision = signal(0);
  protected readonly type = computed(() => {
    this.revision();
    return this.form.controls.type.value;
  });

  constructor() {
    effect(() => {
      this.consultationId();
      if (!this.isDoctor()) return;
      untracked(() => this.reload());
    });
  }

  /** Both lists again (after a prescription was created elsewhere, for example). */
  reload(): void {
    void this.prescriptions.load();
    void this.documents.load();
  }

  // --- Issue a document (EF-42) -----------------------------------------------------------

  protected openIssue(): void {
    this.form.reset();
    this.changed();
    this.issueOpen.set(true);
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLElement>('#document-type')?.focus(),
      {
        injector: this.injector,
      },
    );
  }

  protected changed(): void {
    this.revision.update((value) => value + 1);
  }

  protected touch(field: DocumentField): void {
    this.form.controls[field].markAsTouched();
    this.changed();
  }

  /** Local check (required fields of the template, 1–365 days) or the server's message. */
  protected errorOf(field: DocumentField): string | null {
    this.revision();
    const control = this.form.controls[field];
    if (!control.touched) return null;
    const server = controlError(control);
    if (server) return server;
    const required = requiredDocumentFields(this.type()).includes(field);
    return required && !control.value.trim() ? fr.validation.required : null;
  }

  protected describe(field: DocumentField, hint: boolean): string | null {
    return describedBy(`document-${field}`, hint, this.errorOf(field));
  }

  protected async issue(): Promise<void> {
    if (this.issuing()) return;
    this.form.markAllAsTouched();
    this.changed();
    const fields: DocumentField[] = ['purpose', 'leaveStart', 'leaveDays', 'recipient', 'body'];
    if (fields.some((field) => this.errorOf(field) !== null)) {
      this.focusFirstInvalid();
      return;
    }
    this.issuing.set(true);
    try {
      const issued = await this.api.invoke(
        consultationDocumentsCreate,
        { consultation_id: this.consultationId(), body: documentRequest(this.form.getRawValue()) },
        silentErrors(),
      );
      this.issueOpen.set(false);
      this.notifications.success(docs.issued(this.documentLabel(issued)));
      void this.documents.load();
      this.pdf.set(this.pdfOf(issued));
    } catch (error: unknown) {
      const apiError = asApiError(error);
      if (apiError.status === 400) {
        const unmatched: string[] = [];
        for (const [name, messages] of Object.entries(apiError.fields)) {
          const field = SERVER_FIELDS[name];
          if (field) {
            this.form.controls[field].setErrors({ server: messages.join(' ') });
          } else {
            unmatched.push(...messages);
          }
        }
        this.notifications.error(unmatched.length > 0 ? unmatched.join(' ') : apiError.message);
        this.changed();
        this.focusFirstInvalid();
      } else if (apiError.status !== 401) {
        this.notifications.error(apiError.message);
      }
    } finally {
      this.issuing.set(false);
    }
  }

  // --- PDF (EF-43) ------------------------------------------------------------------------

  private pdfOf(document: GeneratedDocument): PdfRequest {
    const id = document.id;
    return {
      name: this.documentLabel(document),
      fileName: document.file_name,
      load: () => this.api.invoke(documentsPdf, { document_id: id }, silentErrors()),
    };
  }

  protected async onDocumentAction(event: RowActionEvent<GeneratedDocument>): Promise<void> {
    const request = this.pdfOf(event.row);
    if (event.action === 'preview') {
      this.pdf.set(request);
      return;
    }
    try {
      saveBlob(await request.load(), request.fileName);
      this.notifications.success(text.pdf.downloaded(request.fileName));
    } catch (error: unknown) {
      if (asApiError(error).status !== 401) this.notifications.error(text.pdf.downloadError);
    }
  }

  private focusFirstInvalid(): void {
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      { injector: this.injector },
    );
  }
}
