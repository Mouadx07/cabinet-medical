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
import { RouterLink } from '@angular/router';

import { Api, billingPatientBalance, invoicesList } from '../../../core/api';
import { Invoice } from '../../../core/api/models/invoice';
import { PatientBalance } from '../../../core/api/models/patient-balance';
import { silentErrors } from '../../../core/http/http-context';
import { fr } from '../../../i18n/fr';
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../../../ui/buttons/button-classes';
import { formatMoney } from '../../../ui/format/format';
import { ListView } from '../../../ui/list-view/list-view';
import { ListColumn } from '../../../ui/list-view/list-view.model';
import {
  INVOICE_COLUMNS,
  NEW_INVOICE_URL,
  invoiceName,
  invoiceUrl,
} from '../../billing/billing.model';
import { PagedList } from './paged-list';

const text = fr.pages.billing.patientTab;
const billing = fr.pages.billing;

/** The patient is implied by the tab: its columns are left out. */
const COLUMNS: readonly ListColumn<Invoice>[] = INVOICE_COLUMNS.filter(
  (column) => column.key !== 'patient' && column.key !== 'file_number',
).flatMap((column): ListColumn<Invoice>[] =>
  column.key === 'total'
    ? [column, { key: 'paid', label: billing.columns.paid, type: 'money' }]
    : [column],
);

/**
 * « Factures » tab of the patient form (EF-50, D-50, D-54), doctor and secretary: balance due,
 * total invoiced net of credit notes and total paid net of refunds, then every invoice of the
 * patient (drafts included, archived drafts left out), page by page; each opens its form,
 * where its payments, receipts and credit notes are. `canCreate` (billing.manage) offers
 * « Nouvelle facture » for this patient.
 */
@Component({
  selector: 'mc-invoices-tab',
  imports: [ListView, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3' },
  template: `
    <div class="flex flex-wrap items-start gap-3">
      @if (balance(); as current) {
        <dl class="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-3" data-testid="patient-balance">
          @for (figure of figures(); track figure.key) {
            <div class="rounded-card border border-border bg-surface px-3.5 py-3">
              <dt class="text-12 text-text-muted">{{ figure.label }}</dt>
              <dd
                class="font-display text-20 font-extrabold tabular-nums"
                [attr.data-testid]="'balance-' + figure.key"
                [class.text-danger]="figure.danger"
              >
                {{ figure.value }}
              </dd>
            </div>
          }
        </dl>
      } @else if (balanceError()) {
        <p role="alert" class="flex-1 text-sm font-medium text-danger" data-testid="balance-error">
          {{ text.balanceError }}
        </p>
      } @else {
        <span class="flex-1"></span>
      }
      @if (canCreate()) {
        <a
          data-testid="patient-new-invoice"
          [class]="primaryClass"
          [routerLink]="newUrl"
          [queryParams]="{ patient: patientId() }"
          >{{ text.newInvoice }}</a
        >
      }
    </div>
    <mc-list-view
      data-testid="invoices-list"
      [caption]="text.caption"
      [columns]="columns"
      [rows]="list.rows()"
      [rowId]="rowId"
      [rowLabel]="rowLabel"
      [rowLink]="rowLink"
      [loading]="list.loading()"
      [error]="list.error()"
      [errorTitle]="text.loadError"
      [emptyTitle]="text.emptyTitle"
      [emptyBody]="text.emptyBody"
      (retry)="list.load()"
    />
    @if (list.hasMore() && !list.loading()) {
      <button type="button" class="self-start" [class]="secondaryClass" (click)="list.load(true)">
        {{ more }}
      </button>
    }
  `,
})
export class InvoicesTab {
  readonly patientId = input.required<string>();
  /** « Créer une facture » (billing.manage, §3.2). */
  readonly canCreate = input(false);

  protected readonly text = text;
  protected readonly more = fr.pages.patients.record.more;
  protected readonly columns = COLUMNS;
  protected readonly newUrl = NEW_INVOICE_URL;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly rowId = (row: Invoice): string => row.id;
  protected readonly rowLabel = (row: Invoice): string => invoiceName(row);
  protected readonly rowLink = (row: Invoice): string => invoiceUrl(row);

  private readonly api = inject(Api);
  protected readonly list = new PagedList<Invoice>((page) =>
    this.api.invoke(invoicesList, { patient: this.patientId(), page }, silentErrors()),
  );
  protected readonly balance = signal<PatientBalance | null>(null);
  protected readonly balanceError = signal(false);
  protected readonly figures = computed(() => {
    const balance = this.balance();
    if (!balance) return [];
    return [
      {
        key: 'due',
        label: text.balanceDue,
        value: formatMoney(balance.balance_due),
        danger: Number(balance.balance_due) > 0,
      },
      {
        key: 'invoiced',
        label: text.totalInvoiced,
        value: formatMoney(balance.total_invoiced),
        danger: false,
      },
      { key: 'paid', label: text.totalPaid, value: formatMoney(balance.total_paid), danger: false },
    ];
  });

  constructor() {
    effect(() => {
      this.patientId();
      untracked(() => {
        void this.list.load();
        void this.loadBalance();
      });
    });
  }

  private async loadBalance(): Promise<void> {
    const id = this.patientId();
    this.balance.set(null);
    this.balanceError.set(false);
    try {
      const balance = await this.api.invoke(billingPatientBalance, { id }, silentErrors());
      if (id === this.patientId()) this.balance.set(balance);
    } catch {
      if (id === this.patientId()) this.balanceError.set(true);
    }
  }
}
