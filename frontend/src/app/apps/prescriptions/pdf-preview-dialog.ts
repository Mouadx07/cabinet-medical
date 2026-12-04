import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';

import { fr } from '../../i18n/fr';
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../../ui/buttons/button-classes';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import { saveBlob } from '../patients/record/patient-record.model';

const text = fr.pages.prescriptions.pdf;

/** A PDF to show: its name, its file name and how to fetch it (each call is audited, EF-43). */
export interface PdfRequest {
  readonly name: string;
  readonly fileName: string;
  readonly load: () => Promise<Blob>;
}

/**
 * PDF preview of a prescription, certificate or letter (EF-41, EF-42): fetched once when
 * opened, shown in a frame, downloadable from the same bytes. The blob lives only in memory:
 * its object URL is revoked on close and on destroy.
 */
@Component({
  selector: 'mc-pdf-preview-dialog',
  imports: [ModalDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-modal-dialog
      [open]="request() !== null"
      [heading]="heading()"
      [wide]="true"
      [dismissible]="true"
      (dismissed)="closed.emit()"
    >
      <div class="flex flex-col gap-3" data-testid="pdf-preview">
        @if (failed()) {
          <div role="alert" class="flex flex-wrap items-center gap-3" data-testid="pdf-error">
            <p class="text-sm text-text">{{ text.error }}</p>
            <button
              type="button"
              data-testid="pdf-retry"
              [class]="secondaryClass"
              (click)="fetch()"
            >
              {{ text.retry }}
            </button>
          </div>
        } @else if (!frameUrl()) {
          <span
            role="status"
            aria-busy="true"
            [attr.aria-label]="loadingLabel"
            class="block h-64 animate-pulse rounded-card bg-surface-muted"
          ></span>
        } @else {
          <iframe
            data-testid="pdf-frame"
            [src]="frameUrl()"
            [title]="request()?.name ?? ''"
            class="h-[65vh] w-full rounded-card border border-border"
          ></iframe>
        }
        <div class="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            data-testid="pdf-download"
            [class]="secondaryClass"
            [disabled]="!blob()"
            (click)="download()"
          >
            {{ text.download }}
          </button>
          <button type="button" cdkFocusInitial [class]="primaryClass" (click)="closed.emit()">
            {{ text.close }}
          </button>
        </div>
      </div>
    </mc-modal-dialog>
  `,
})
export class PdfPreviewDialog {
  readonly request = input<PdfRequest | null>(null);
  readonly closed = output();

  protected readonly text = text;
  protected readonly loadingLabel = fr.formView.loading;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  private readonly sanitizer = inject(DomSanitizer);

  protected readonly blob = signal<Blob | null>(null);
  protected readonly failed = signal(false);
  private readonly objectUrl = signal<string | null>(null);
  protected readonly frameUrl = computed<SafeResourceUrl | null>(() => {
    const url = this.objectUrl();
    return url ? this.sanitizer.bypassSecurityTrustResourceUrl(url) : null;
  });
  protected readonly heading = computed(() => {
    const request = this.request();
    return request ? text.heading(request.name) : '';
  });
  private token = 0;

  constructor() {
    effect(() => {
      const request = this.request();
      untracked(() => {
        this.release();
        if (request) void this.fetch();
      });
    });
    inject(DestroyRef).onDestroy(() => this.release());
  }

  protected async fetch(): Promise<void> {
    const request = this.request();
    if (!request) return;
    const token = ++this.token;
    this.release(false);
    try {
      const blob = await request.load();
      if (token !== this.token) return;
      const pdf =
        blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
      this.blob.set(pdf);
      this.objectUrl.set(URL.createObjectURL(pdf));
    } catch {
      if (token === this.token) this.failed.set(true);
    }
  }

  protected download(): void {
    const blob = this.blob();
    const request = this.request();
    if (blob && request) saveBlob(blob, request.fileName);
  }

  /** Drops the bytes and revokes their URL (nothing of the document stays in the page). */
  private release(invalidate = true): void {
    if (invalidate) this.token++;
    const url = this.objectUrl();
    if (url) URL.revokeObjectURL(url);
    this.objectUrl.set(null);
    this.blob.set(null);
    this.failed.set(false);
  }
}
