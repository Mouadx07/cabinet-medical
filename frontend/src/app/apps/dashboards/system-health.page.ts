import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { LucideRotateCw } from '@lucide/angular';

import { Api, dashboardsSystemHealth } from '../../core/api';
import { HealthService } from '../../core/api/models/health-service';
import { SystemHealth } from '../../core/api/models/system-health';
import { asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { LINK_CLASS, SECONDARY_BUTTON_CLASS } from '../../ui/buttons/button-classes';
import { formatDateTime } from '../../ui/format/format';
import { formatAuc } from './noshow-forecast-card';
import { ListView } from '../../ui/list-view/list-view';
import { ListColumn, StatusOption } from '../../ui/list-view/list-view.model';

const text = fr.pages.dashboards.health;

const STATUSES: Readonly<Record<string, StatusOption>> = {
  up: { label: text.statuses.up, tone: 'success' },
  down: { label: text.statuses.down, tone: 'danger' },
  unknown: { label: text.statuses.unknown, tone: 'neutral' },
};

const COLUMNS: readonly ListColumn<HealthService>[] = [
  { key: 'label', label: text.service },
  { key: 'status', label: text.status, type: 'status', statuses: STATUSES },
];

/**
 * The Administrateur's dashboard (EF-56, D-02): state of the API, the database, the cache,
 * the AI service, Ollama and the mail server, the deployed version and the date of the last
 * backup. The API answers in under 3 s even when services are down. When the optional
 * `monitoring` profile runs (ENF-26, D-66), a link opens Grafana in a new tab.
 */
@Component({
  selector: 'mc-system-health-page',
  imports: [ListView, LucideRotateCw],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col', 'data-dashboard': 'admin' },
  template: `
    <section class="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 pb-3.5">
      <div>
        <h1
          class="font-display text-24 font-extrabold tracking-tight text-text"
          data-testid="dashboard-title"
        >
          {{ text.title }}
        </h1>
        <p class="mt-1 text-13 text-text-muted">{{ text.intro }}</p>
      </div>
      <button
        type="button"
        data-testid="health-refresh"
        [class]="secondaryClass"
        [disabled]="loading()"
        (click)="load()"
      >
        <svg lucideRotateCw [size]="16" aria-hidden="true"></svg>
        {{ text.refresh }}
      </button>
    </section>
    <div class="flex flex-col gap-4 px-5 pb-6">
      <mc-list-view
        [caption]="text.caption"
        [columns]="columns"
        [rows]="services()"
        [rowId]="rowId"
        [rowLabel]="rowLabel"
        [loading]="loading()"
        [error]="failed()"
        [errorTitle]="text.loadError"
        [emptyTitle]="text.emptyTitle"
        (retry)="load()"
      />
      @if (health(); as current) {
        <dl
          class="grid w-full max-w-xl grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 rounded-card border border-border bg-surface p-4 text-sm"
          data-testid="health-facts"
        >
          <dt class="text-text-muted">{{ text.version }}</dt>
          <dd class="font-semibold text-text" data-testid="health-version">
            {{ current.version }}
          </dd>
          <dt class="text-text-muted">{{ text.lastBackup }}</dt>
          <dd class="font-semibold text-text tabular-nums" data-testid="health-backup">
            {{ lastBackup() }}
          </dd>
          <dt class="text-text-muted">{{ text.checkedAt }}</dt>
          <dd class="text-text tabular-nums" data-testid="health-checked">
            {{ dateTime(current.checked_at) }}
          </dd>
        </dl>
        <!-- EF-74 (T-63): the Administrateur sees the model's metadata only, never a forecast. -->
        <section
          class="w-full max-w-xl rounded-card border border-border bg-surface p-4 text-sm"
          aria-labelledby="health-noshow-heading"
          data-testid="health-noshow"
        >
          <h2 id="health-noshow-heading" class="mb-2 text-14 font-bold text-text">
            {{ text.noshow }}
          </h2>
          @if (current.noshow_model; as model) {
            @if (model.available) {
              <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
                <dt class="text-text-muted">{{ text.noshowModel }}</dt>
                <dd class="font-semibold text-text" data-testid="health-noshow-kind">
                  {{ model.model_kind ? text.modelKinds[model.model_kind] : '—' }}
                </dd>
                <dt class="text-text-muted">{{ text.noshowVersion }}</dt>
                <dd class="text-text tabular-nums" data-testid="health-noshow-version">
                  {{ model.version }}
                </dd>
                <dt class="text-text-muted">{{ text.noshowTrained }}</dt>
                <dd class="text-text tabular-nums" data-testid="health-noshow-trained">
                  {{ model.trained_at ? dateTime(model.trained_at) : '—' }}
                </dd>
                <dt class="text-text-muted">{{ text.noshowAuc }}</dt>
                <dd class="text-text tabular-nums" data-testid="health-noshow-auc">
                  {{ text.aucVsBaseline(auc(model.auc), auc(model.baseline_auc)) }}
                </dd>
              </dl>
            } @else {
              <p class="text-text-muted" data-testid="health-noshow-none">
                {{ model.message ?? text.noModel }}
              </p>
            }
          }
        </section>
        <!-- ENF-26 (T-64, D-66): Grafana listens on the server's loopback only. -->
        <section
          class="w-full max-w-xl rounded-card border border-border bg-surface p-4 text-sm"
          aria-labelledby="health-monitoring-heading"
          data-testid="health-monitoring"
        >
          <h2 id="health-monitoring-heading" class="mb-2 text-14 font-bold text-text">
            {{ text.monitoring }}
          </h2>
          @if (current.monitoring.enabled) {
            <a
              [class]="linkClass"
              data-testid="health-grafana-link"
              target="_blank"
              rel="noopener"
              [href]="current.monitoring.grafana_url"
              aria-describedby="health-grafana-hint"
            >
              {{ text.openGrafana }}<span class="sr-only"> {{ text.newTab }}</span>
            </a>
            <p
              id="health-grafana-hint"
              class="mt-1 text-text-muted"
              data-testid="health-grafana-hint"
            >
              {{ text.grafanaHint }}
            </p>
          } @else {
            <p class="text-text-muted" data-testid="health-monitoring-off">
              {{ text.monitoringOff }}
            </p>
          }
        </section>
      }
    </div>
  `,
})
export class SystemHealthPage {
  protected readonly text = text;
  protected readonly columns = COLUMNS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly linkClass = LINK_CLASS;
  protected readonly dateTime = formatDateTime;
  protected readonly auc = formatAuc;
  protected readonly rowId = (row: HealthService): string => row.key;
  protected readonly rowLabel = (row: HealthService): string => row.label;

  private readonly api = inject(Api);
  protected readonly health = signal<SystemHealth | null>(null);
  protected readonly loading = signal(true);
  protected readonly failed = signal(false);
  protected readonly services = computed(() => this.health()?.services ?? []);
  protected readonly lastBackup = computed(() => {
    const at = this.health()?.last_backup_at ?? null;
    return at ? formatDateTime(at) : text.noBackup;
  });

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    try {
      this.health.set(await this.api.invoke(dashboardsSystemHealth, {}, silentErrors()));
    } catch (error: unknown) {
      this.health.set(null);
      if (asApiError(error).status !== 401) this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }
}
