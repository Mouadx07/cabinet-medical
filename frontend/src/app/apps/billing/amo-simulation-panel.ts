import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';

import { Api, invoicesAmoSimulation } from '../../core/api';
import { AmoSimulation } from '../../core/api/models/amo-simulation';
import { AmoSimulationLine } from '../../core/api/models/amo-simulation-line';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { SECONDARY_BUTTON_CLASS } from '../../ui/buttons/button-classes';
import { formatMoney, formatPercent } from '../../ui/format/format';
import { ListView } from '../../ui/list-view/list-view';
import { ListColumn } from '../../ui/list-view/list-view.model';

const text = fr.pages.billing.amo;

const COLUMNS: readonly ListColumn<AmoSimulationLine>[] = [
  {
    key: 'act',
    label: text.act,
    value: (line) => `${line.act_code} — ${line.label} × ${line.quantity}`,
  },
  { key: 'amount', label: text.amount, type: 'money' },
  {
    key: 'base',
    label: text.base,
    value: (line) => (line.base ? formatMoney(line.base) : text.noRule),
  },
  { key: 'rate', label: text.rate, value: (line) => (line.rate ? formatPercent(line.rate) : '—') },
  { key: 'reimbursed', label: text.reimbursed, type: 'money' },
];

/**
 * AMO reimbursement simulation of a saved invoice (EF-64, D-60): per line and in total, the
 * estimated reimbursed part and patient part, computed by the server with the clinic's current
 * rules (never by the browser). Default rules raise « à vérifier auprès de l'ANAM ». Offers
 * the pre-filled care sheet (EF-65) for an issued, not cancelled invoice of a covered patient.
 * Shown to the roles with « Créer une facture » only (doctor, secretary; D-60, D-10).
 */
@Component({
  selector: 'mc-amo-simulation-panel',
  imports: [ListView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3', 'data-testid': 'amo-panel' },
  template: `
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-15 font-bold text-text">{{ text.heading }}</h2>
      @if (canPrintCareSheet()) {
        <button
          type="button"
          data-testid="care-sheet"
          [class]="secondaryClass"
          (click)="careSheet.emit()"
        >
          {{ printLabel }}
        </button>
      }
    </div>
    @if (simulation(); as result) {
      <dl class="flex flex-wrap gap-x-8 gap-y-1 text-sm" data-testid="amo-coverage">
        <div class="flex gap-2">
          <dt class="text-text-muted">{{ text.organism }}</dt>
          <dd class="font-semibold">{{ result.organism_label }}</dd>
        </div>
        @if (result.registration_number) {
          <div class="flex gap-2">
            <dt class="text-text-muted">{{ text.registration }}</dt>
            <dd class="tabular-nums">{{ result.registration_number }}</dd>
          </div>
        }
        <div class="flex gap-2">
          <dt class="text-text-muted">{{ text.ald }}</dt>
          <dd>{{ result.is_ald ? text.yes : text.no }}</dd>
        </div>
      </dl>
      @for (message of notices(); track message) {
        <p
          class="rounded-control bg-warning-tint px-3 py-2 text-sm text-text"
          data-testid="amo-notice"
        >
          {{ message }}
        </p>
      }
    }
    <mc-list-view
      [caption]="text.caption"
      [columns]="columns"
      [rows]="simulation()?.lines ?? []"
      [rowId]="rowId"
      [rowLabel]="rowLabel"
      [loading]="loading()"
      [error]="error()"
      [errorTitle]="text.loadError"
      [emptyTitle]="text.caption"
      (retry)="load()"
    />
    @if (simulation(); as result) {
      <dl
        class="ms-auto grid w-full max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm"
        data-testid="amo-totals"
      >
        <dt class="text-text-muted">{{ text.netTotal }}</dt>
        <dd class="text-end tabular-nums" data-testid="amo-net">{{ money(result.net_total) }}</dd>
        <dt class="text-text-muted">{{ text.totalReimbursed }}</dt>
        <dd class="text-end tabular-nums" data-testid="amo-reimbursed">
          {{ money(result.reimbursed) }}
        </dd>
        <dt class="font-bold text-text">{{ text.patientPart }}</dt>
        <dd class="text-end font-bold tabular-nums" data-testid="amo-patient-part">
          {{ money(result.patient_part) }}
        </dd>
      </dl>
      <p class="text-end text-12 text-text-muted">{{ text.note }}</p>
    }
  `,
})
export class AmoSimulationPanel {
  readonly invoiceId = input.required<string>();
  /** The invoice's version: a new one (saved draft, payment, credit note) recomputes. */
  readonly version = input.required<number>();
  /** Issued and not cancelled: a care sheet can be printed. */
  readonly printable = input(false);
  readonly careSheet = output();

  protected readonly text = text;
  protected readonly printLabel = fr.pages.billing.actions.careSheet;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly columns = COLUMNS;
  protected readonly money = formatMoney;
  protected readonly rowId = (line: AmoSimulationLine): string => String(line.position);
  protected readonly rowLabel = (line: AmoSimulationLine): string =>
    `${line.act_code} — ${line.label}`;

  private readonly api = inject(Api);
  protected readonly simulation = signal<AmoSimulation | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal(false);

  protected readonly canPrintCareSheet = computed(
    () => this.printable() && !!this.simulation() && this.simulation()?.organism !== 'NONE',
  );
  protected readonly notices = computed(() => {
    const result = this.simulation();
    if (!result) return [];
    if (result.organism === 'NONE') return [text.noCoverage];
    const messages: string[] = [];
    if (result.to_verify) messages.push(text.toVerify);
    if (result.lines.some((line) => line.rule_missing)) messages.push(text.missingRule);
    return messages;
  });

  constructor() {
    effect(() => {
      this.invoiceId();
      this.version();
      untracked(() => void this.load());
    });
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(false);
    try {
      this.simulation.set(
        await this.api.invoke(invoicesAmoSimulation, { id: this.invoiceId() }, silentErrors()),
      );
    } catch {
      this.simulation.set(null);
      this.error.set(true);
    } finally {
      this.loading.set(false);
    }
  }
}
