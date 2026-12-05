import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';

import { Api, billingCashClosing, billingCashClosingPdf } from '../../core/api';
import { CashClosing } from '../../core/api/models/cash-closing';
import { CashMode } from '../../core/api/models/cash-mode';
import { asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../../ui/buttons/button-classes';
import { formatDate, formatMoney } from '../../ui/format/format';
import { FormField, INPUT_CLASS, controlError, describedBy } from '../../ui/forms/form-field';
import { ListView } from '../../ui/list-view/list-view';
import { ListColumn } from '../../ui/list-view/list-view.model';
import { todayIso } from '../patients/patients.model';
import { PdfPreviewDialog, PdfRequest } from '../prescriptions/pdf-preview-dialog';
import { CASH_CLOSING_URL, notFutureValidator } from './billing.model';

const text = fr.pages.billing.cashClosing;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const COLUMNS: readonly ListColumn<CashMode>[] = [
  { key: 'mode', label: text.mode, value: (row) => row.mode_label },
  { key: 'count', label: text.count, type: 'number' },
  { key: 'paid', label: text.paid, type: 'money' },
  { key: 'refunded', label: text.refunded, type: 'money' },
  { key: 'net', label: text.net, type: 'money' },
];

/**
 * Cash closing (EF-51, D-54): payments and refunds of one Casablanca day per mode, the day's
 * totals and the PDF export. A report only: the day is not locked. The day is in the URL
 * (`?date=AAAA-MM-JJ`, today by default) and can never be in the future.
 */
@Component({
  selector: 'mc-cash-closing-page',
  imports: [FormField, ListView, PdfPreviewDialog, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col' },
  template: `
    <section class="px-5 pt-5 pb-3.5">
      <h1 class="font-display text-24 font-extrabold tracking-tight text-text">
        {{ text.title }}
      </h1>
      <p class="mt-1 text-13 text-text-muted">{{ text.note }}</p>
    </section>
    <div class="flex flex-col gap-4 px-5 pb-6">
      <form
        novalidate
        class="flex flex-wrap items-end gap-3"
        data-testid="closing-form"
        (submit)="$event.preventDefault(); show()"
      >
        <mc-form-field fieldId="closing-date" [label]="text.date" [error]="dateError()">
          <input
            id="closing-date"
            type="date"
            data-testid="closing-date"
            [formControl]="dateControl"
            [attr.max]="today"
            [class]="inputClass"
            [attr.aria-invalid]="!!dateError()"
            [attr.aria-describedby]="describedBy('closing-date', false, dateError())"
          />
        </mc-form-field>
        <button type="submit" data-testid="closing-show" [class]="secondaryClass">
          {{ text.show }}
        </button>
        <button
          type="button"
          data-testid="closing-export"
          [class]="primaryClass"
          [disabled]="!report()"
          (click)="export()"
        >
          {{ text.export }}
        </button>
      </form>
      <mc-list-view
        [caption]="caption()"
        [columns]="columns"
        [rows]="rows()"
        [rowId]="rowId"
        [rowLabel]="rowLabel"
        [loading]="loading()"
        [error]="error()"
        [errorTitle]="text.loadError"
        [emptyTitle]="emptyTitle()"
        (retry)="load()"
      />
      @if (report(); as current) {
        @if (rows().length > 0) {
          <dl
            class="ms-auto grid w-full max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm"
            data-testid="closing-totals"
          >
            <dt class="text-text-muted">{{ text.paid }}</dt>
            <dd class="text-end tabular-nums" data-testid="closing-paid">
              {{ money(current.total_paid) }}
            </dd>
            <dt class="text-text-muted">{{ text.refunded }}</dt>
            <dd class="text-end tabular-nums" data-testid="closing-refunded">
              {{ money(current.total_refunded) }}
            </dd>
            <dt class="font-bold text-text">{{ text.total }}</dt>
            <dd class="text-end font-bold tabular-nums" data-testid="closing-net">
              {{ money(current.net) }}
            </dd>
          </dl>
        }
      }
    </div>
    <mc-pdf-preview-dialog [request]="pdf()" (closed)="pdf.set(null)" />
  `,
})
export class CashClosingPage {
  /** `?date=AAAA-MM-JJ`; today when absent. */
  readonly date = input<string | undefined>();

  protected readonly text = text;
  protected readonly columns = COLUMNS;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly money = formatMoney;
  protected readonly today = todayIso();
  protected readonly rowId = (row: CashMode): string => row.mode;
  protected readonly rowLabel = (row: CashMode): string => row.mode_label;

  private readonly api = inject(Api);
  private readonly router = inject(Router);

  protected readonly dateControl = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, notFutureValidator(text.dateFuture)],
  });
  protected readonly report = signal<CashClosing | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  protected readonly pdf = signal<PdfRequest | null>(null);
  private readonly day = computed(() => {
    const date = this.date();
    return date && DAY.test(date) && date <= this.today ? date : this.today;
  });

  /** A day without payment nor refund shows the empty state, not four zero rows. */
  protected readonly rows = computed(() => {
    const report = this.report();
    return report && (report.payment_count > 0 || Number(report.total_refunded) > 0)
      ? report.modes
      : [];
  });
  protected readonly caption = computed(() => text.caption(formatDate(this.day())));
  protected readonly emptyTitle = computed(() => text.empty(formatDate(this.day())));

  constructor() {
    effect(() => {
      const day = this.day();
      untracked(() => {
        this.dateControl.setValue(day);
        void this.load();
      });
    });
  }

  protected dateError(): string | null {
    return controlError(this.dateControl);
  }

  protected show(): void {
    this.dateControl.markAsTouched();
    if (this.dateControl.invalid) return;
    const date = this.dateControl.value;
    if (date === this.day()) {
      void this.load();
      return;
    }
    void this.router.navigate([CASH_CLOSING_URL], {
      queryParams: { date: date === this.today ? null : date },
    });
  }

  async load(): Promise<void> {
    const day = this.day();
    this.loading.set(true);
    this.error.set(false);
    try {
      const report = await this.api.invoke(billingCashClosing, { date: day }, silentErrors());
      if (day === this.day()) this.report.set(report);
    } catch (error: unknown) {
      if (asApiError(error).status !== 401) this.error.set(true);
      this.report.set(null);
    } finally {
      this.loading.set(false);
    }
  }

  protected export(): void {
    const day = this.day();
    this.pdf.set({
      name: text.pdfName(formatDate(day)),
      fileName: `cloture-caisse-${day}.pdf`,
      load: () => this.api.invoke(billingCashClosingPdf, { date: day }, silentErrors()),
    });
  }
}
