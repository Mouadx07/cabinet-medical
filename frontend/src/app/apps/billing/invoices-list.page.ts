import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  Subject,
  catchError,
  distinctUntilChanged,
  forkJoin,
  from,
  map,
  of,
  switchMap,
  tap,
} from 'rxjs';

import { Api, billingPatientBalance, invoicesList, invoicesSummary } from '../../core/api';
import { InvoicesList$Params } from '../../core/api/fn/invoices/invoices-list';
import { Invoice } from '../../core/api/models/invoice';
import { InvoiceSummary } from '../../core/api/models/invoice-summary';
import { PatientBalance } from '../../core/api/models/patient-balance';
import { AuthService } from '../../core/auth/auth.service';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { LINK_CLASS } from '../../ui/buttons/button-classes';
import { ControlPanel, Crumb } from '../../ui/control-panel/control-panel';
import { ControlPanelState } from '../../ui/control-panel/control-panel.state';
import { formatMoney } from '../../ui/format/format';
import { ListView } from '../../ui/list-view/list-view';
import {
  INVOICE_COLUMNS,
  INVOICE_FILTERS,
  NEW_INVOICE_URL,
  canManageBilling,
  invoiceGroups,
  invoiceName,
  invoicePatientName,
  invoiceUrl,
  invoicesListParams,
} from './billing.model';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface PageData {
  readonly rows: readonly Invoice[];
  readonly count: number;
  readonly summary: readonly InvoiceSummary[];
}

/**
 * Invoice list (EF-46, EF-50): grouped by status in workflow order, each group with its count
 * and its exact Σ total / Σ rest to pay from `GET /api/invoices/summary` (the same filters),
 * 25 invoices per page. Filters: status, issue period, archived drafts; search on the number.
 * `?patient=<id>` (patient smart counter, « Factures » tab) narrows it to one patient and
 * shows their balance due.
 */
@Component({
  selector: 'mc-invoices-list-page',
  imports: [ControlPanel, ListView, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col' },
  template: `
    <mc-control-panel
      [breadcrumb]="breadcrumb"
      [subtitle]="subtitle()"
      [newLabel]="canManage() ? text.newInvoice : null"
      [newLink]="canManage() ? newUrl : null"
      [searchLabel]="text.searchLabel"
      [searchPlaceholder]="text.searchPlaceholder"
      [filters]="filters"
      [singleSearch]="true"
      [total]="total()"
      favoritesKey="invoices"
      (stateChange)="panel.set($event)"
    />
    <div class="flex flex-col gap-3 px-5 pb-6">
      @if (patientId(); as id) {
        <p
          data-testid="patient-filter"
          class="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-card border border-border bg-surface px-4 py-2.5 text-sm"
        >
          <span class="font-semibold text-text">{{ patientLabel() }}</span>
          @if (balance(); as current) {
            <span
              data-testid="patient-balance"
              class="font-semibold tabular-nums"
              [class.text-danger]="due()"
              >{{ text.patientBalance(money(current.balance_due)) }}</span
            >
          }
          <a
            data-testid="clear-patient"
            [class]="linkClass + ' ms-auto'"
            [routerLink]="[]"
            [queryParams]="{ patient: null, page: null }"
            queryParamsHandling="merge"
            >{{ text.clearPatient }}</a
          >
        </p>
      }
      <mc-list-view
        [caption]="text.caption"
        [columns]="columns"
        [groups]="groups()"
        [rowId]="rowId"
        [rowLabel]="rowLabel"
        [rowLink]="rowLink"
        [loading]="loading()"
        [error]="error()"
        [errorTitle]="text.loadError"
        [emptyTitle]="filtered() ? text.emptyFilteredTitle : text.emptyTitle"
        [emptyBody]="filtered() ? text.emptyFilteredBody : text.emptyBody"
        [emptyActionLabel]="!filtered() && canManage() ? text.emptyAction : null"
        [emptyActionLink]="!filtered() && canManage() ? newUrl : null"
        (retry)="reload()"
      />
    </div>
  `,
})
export class InvoicesListPage {
  protected readonly text = fr.pages.billing;
  protected readonly filters = INVOICE_FILTERS;
  protected readonly columns = INVOICE_COLUMNS;
  protected readonly newUrl = NEW_INVOICE_URL;
  protected readonly linkClass = LINK_CLASS;
  protected readonly money = formatMoney;
  protected readonly breadcrumb: readonly Crumb[] = [{ label: fr.apps.billing }];
  protected readonly rowId = (invoice: Invoice): string => invoice.id;
  protected readonly rowLabel = (invoice: Invoice): string => invoiceName(invoice);
  protected readonly rowLink = (invoice: Invoice): string => invoiceUrl(invoice);

  private readonly api = inject(Api);
  private readonly auth = inject(AuthService);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });

  protected readonly panel = signal<ControlPanelState | null>(null);
  protected readonly data = signal<PageData | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  protected readonly filtered = signal(false);
  protected readonly balance = signal<PatientBalance | null>(null);

  protected readonly canManage = computed(() => canManageBilling(this.auth.user()?.roles));
  protected readonly patientId = computed(() => {
    const id = this.params().get('patient');
    return id && UUID.test(id) ? id : null;
  });
  protected readonly groups = computed(() => {
    const data = this.data();
    return data ? invoiceGroups(data.rows, data.summary) : [];
  });
  protected readonly total = computed(() => this.data()?.count ?? null);
  protected readonly subtitle = computed(() => {
    const total = this.total();
    return total === null ? null : this.text.count(total);
  });
  protected readonly patientLabel = computed(() => {
    const balance = this.balance();
    const fromRows = this.data()?.rows[0]?.patient;
    const patient = balance?.patient ?? fromRows;
    return patient ? this.text.patientFilter(invoicePatientName(patient)) : '';
  });
  protected readonly due = computed(() => Number(this.balance()?.balance_due ?? 0) > 0);

  private readonly queries = new Subject<{ params: InvoicesList$Params; key: string }>();
  private lastParams: InvoicesList$Params | null = null;
  private retries = 0;

  constructor() {
    const destroyRef = inject(DestroyRef);
    this.queries
      .pipe(
        distinctUntilChanged((a, b) => a.key === b.key),
        tap(() => {
          this.loading.set(true);
          this.error.set(false);
        }),
        switchMap(({ params }) => {
          // The summary takes the same filters, without the page.
          const filters = { ...params };
          delete filters.page;
          return forkJoin({
            page: from(this.api.invoke(invoicesList, params, silentErrors())),
            summary: from(this.api.invoke(invoicesSummary, filters, silentErrors())),
          }).pipe(
            map((result): PageData | null => ({
              rows: result.page.results,
              count: result.page.count,
              summary: result.summary,
            })),
            catchError(() => of(null)),
          );
        }),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe((data) => {
        this.loading.set(false);
        this.error.set(data === null);
        this.data.set(data);
      });

    effect(() => {
      const state = this.panel();
      if (!state) return;
      const params = invoicesListParams(state, this.patientId());
      this.lastParams = params;
      this.filtered.set(state.filters.length > 0 || state.search.length > 0 || !!params.patient);
      this.queries.next({ params, key: JSON.stringify(params) });
    });

    effect((onCleanup) => {
      const id = this.patientId();
      this.balance.set(null);
      if (!id) return;
      let live = true;
      onCleanup(() => (live = false));
      this.api
        .invoke(billingPatientBalance, { id }, silentErrors())
        .then((balance) => live && this.balance.set(balance))
        .catch(() => undefined); // the list still works; only the balance line is missing
    });
  }

  /** « Réessayer » after a load error: same query again. */
  protected reload(): void {
    if (this.lastParams) {
      this.queries.next({ params: this.lastParams, key: `retry-${++this.retries}` });
    }
  }
}
