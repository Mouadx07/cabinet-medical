import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { LucideDownload } from '@lucide/angular';

import {
  Api,
  agendaDoctorsList,
  dashboardsActivity,
  dashboardsActivityExport,
} from '../../core/api';
import { AgendaDoctor } from '../../core/api/models/agenda-doctor';
import { Dashboard } from '../../core/api/models/dashboard';
import { DashboardKindEnum } from '../../core/api/models/dashboard-kind-enum';
import { PeriodKeyEnum } from '../../core/api/models/period-key-enum';
import { AuthService } from '../../core/auth/auth.service';
import { applyServerErrors } from '../../core/forms/apply-server-errors';
import { asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../ui/buttons/button-classes';
import { GraphView } from '../../ui/charts/graph-view';
import { FilterChip, FilterChips } from '../../ui/filter-chips/filter-chips';
import { formatDate } from '../../ui/format/format';
import {
  FormField,
  INPUT_CLASS,
  controlError,
  describedBy,
  focusFirstInvalid,
} from '../../ui/forms/form-field';
import { KpiCard } from '../../ui/kpi-card/kpi-card';
import { SKELETON_DELAY_MS } from '../../ui/states/loading';
import { StatusBadge } from '../../ui/status-badge/status-badge';
import { NoShowForecastCard } from './noshow-forecast-card';
import { saveBlob } from '../patients/record/patient-record.model';
import { allPages } from '../settings/settings-state';
import {
  DASHBOARDS_URL,
  DashboardFilters,
  PERIOD_KEYS,
  apiParams,
  breakdownGraph,
  breakdownRows,
  customPeriodValidator,
  dashboardOf,
  dashboardsOf,
  exportFileName,
  filtersFromUrl,
  filtersToUrl,
  hasPeriodFilter,
  isManager,
  kpiLook,
  kpiTrend,
  sameFilters,
  trendGraph,
} from './dashboards.model';

const text = fr.pages.dashboards;
const SKELETON_CARDS = [0, 1, 2, 3];

/**
 * The activity dashboard of the signed-in user's role (§3.2, US-12): the secretary's day
 * (EF-52), the doctor's own consultations over a period (EF-53), or the Responsable's
 * indicators with the period and doctor filters, the 12-month trend and the CSV export
 * (EF-54). An account with several roles chooses between theirs (`?dashboard=`, D-69), its
 * first role's by default. Every indicator shows its formula on hover (EF-55). Filters live in
 * the URL (`?period=…&start=…&end=…&doctor=…`), never in browser storage.
 */
@Component({
  selector: 'mc-activity-dashboard-page',
  imports: [
    FilterChips,
    FormField,
    GraphView,
    KpiCard,
    LucideDownload,
    NoShowForecastCard,
    ReactiveFormsModule,
    StatusBadge,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col', '[attr.data-dashboard]': 'kind()' },
  template: `
    <section class="px-5 pt-5 pb-3.5">
      <h1
        class="font-display text-24 font-extrabold tracking-tight text-text"
        data-testid="dashboard-title"
      >
        {{ title() }}
      </h1>
      <p class="mt-1 text-13 text-text-muted">{{ intro() }}</p>
      @if (board()) {
        <p class="mt-1 text-13 font-semibold text-text" data-testid="dashboard-scope">
          {{ scope() }}
        </p>
      }
    </section>
    <div class="flex flex-col gap-4 px-5 pb-6">
      @if (kindChips().length > 0 && kind(); as current) {
        <mc-filter-chips
          data-testid="dashboard-kinds"
          [label]="text.kinds"
          [chips]="kindChips()"
          [value]="current"
          (valueChange)="chooseKind($event)"
        />
      }
      @if (showFilters()) {
        <form
          novalidate
          class="flex flex-wrap items-end gap-3"
          data-testid="dashboard-filters"
          [attr.aria-label]="text.filters"
          [formGroup]="form"
          (submit)="$event.preventDefault(); apply()"
        >
          <mc-form-field fieldId="dashboard-period" [label]="text.period">
            <select
              id="dashboard-period"
              data-testid="filter-period"
              formControlName="period"
              [class]="inputClass + ' w-56'"
            >
              @for (key of periods; track key) {
                <option [value]="key">{{ text.periods[key] }}</option>
              }
            </select>
          </mc-form-field>
          @if (form.controls.period.value === 'custom') {
            <mc-form-field fieldId="dashboard-start" [label]="text.start" [error]="error('start')">
              <input
                id="dashboard-start"
                type="date"
                data-testid="filter-start"
                formControlName="start"
                [class]="inputClass + ' w-44'"
                [attr.aria-invalid]="!!error('start')"
                [attr.aria-describedby]="describedBy('dashboard-start', false, error('start'))"
              />
            </mc-form-field>
            <mc-form-field fieldId="dashboard-end" [label]="text.end" [error]="error('end')">
              <input
                id="dashboard-end"
                type="date"
                data-testid="filter-end"
                formControlName="end"
                [class]="inputClass + ' w-44'"
                [attr.aria-invalid]="!!error('end')"
                [attr.aria-describedby]="describedBy('dashboard-end', false, error('end'))"
              />
            </mc-form-field>
          }
          @if (manager()) {
            <mc-form-field
              fieldId="dashboard-doctor"
              [label]="text.doctor"
              [error]="error('doctor')"
            >
              <select
                id="dashboard-doctor"
                data-testid="filter-doctor"
                formControlName="doctor"
                [class]="inputClass + ' w-64'"
                [attr.aria-invalid]="!!error('doctor')"
                [attr.aria-describedby]="describedBy('dashboard-doctor', false, error('doctor'))"
              >
                <option value="">{{ text.allDoctors }}</option>
                @for (doctor of doctors(); track doctor.id) {
                  <option [value]="doctor.id">{{ doctor.full_name }}</option>
                }
              </select>
            </mc-form-field>
          }
          <button
            type="submit"
            data-testid="filter-apply"
            [class]="secondaryClass"
            [disabled]="loading()"
          >
            {{ text.apply }}
          </button>
          @if (manager()) {
            <button
              type="button"
              data-testid="dashboard-export"
              [class]="primaryClass"
              [disabled]="exporting() || !board()"
              (click)="export()"
            >
              @if (exporting()) {
                <span [class]="spinnerClass" aria-hidden="true"></span>
                {{ text.exporting }}
              } @else {
                <svg lucideDownload [size]="16" aria-hidden="true"></svg>
                {{ text.export }}
              }
            </button>
          }
        </form>
        @if (doctorsFailed()) {
          <p role="alert" class="text-sm font-medium text-danger" data-testid="doctors-error">
            {{ text.doctorsError }}
          </p>
        }
      }

      <section [attr.aria-label]="text.indicators" [attr.aria-busy]="loading()">
        @if (showSkeleton()) {
          <div
            class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
            data-testid="dashboard-skeleton"
            aria-hidden="true"
          >
            @for (i of skeletonCards; track i) {
              <div class="h-36 animate-pulse rounded-card bg-surface-muted"></div>
            }
          </div>
        } @else if (failed()) {
          <div
            role="alert"
            class="flex flex-col items-start gap-3 rounded-card border border-border bg-surface p-5"
            data-testid="dashboard-error"
          >
            <p class="text-sm font-semibold text-text">{{ text.loadError }}</p>
            <button type="button" data-testid="retry" [class]="secondaryClass" (click)="load()">
              {{ retryText }}
            </button>
          </div>
        } @else if (invalid()) {
          <p
            class="rounded-card border border-border bg-surface p-5 text-sm text-text-muted"
            data-testid="dashboard-invalid"
          >
            {{ text.invalidFilters }}
          </p>
        } @else if (board(); as current) {
          <p class="mb-2 text-12 text-text-muted">{{ text.hoverHint }}</p>
          <ul [class]="gridClass()" data-testid="kpi-grid">
            @for (kpi of current.kpis; track kpi.key) {
              <li class="grid">
                <mc-kpi-card
                  [key]="kpi.key"
                  [label]="kpi.label"
                  [value]="kpi.value"
                  [unit]="kpi.unit"
                  [formula]="kpi.formula"
                  [numerator]="kpi.numerator"
                  [denominator]="kpi.denominator"
                  [icon]="look(kpi.key).icon"
                  [tone]="look(kpi.key).tone"
                  [trend]="sparkOf(kpi.key)"
                  [trendLabel]="text.sparkline"
                />
              </li>
            }
          </ul>
        }
      </section>

      @if (!failed() && !invalid()) {
        @for (graph of breakdownGraphs(); track graph.key) {
          <div class="grid gap-4 lg:grid-cols-5">
            <mc-graph-view
              class="lg:col-span-2"
              data-testid="breakdown-graph"
              initialType="pie"
              [heading]="graph.label"
              [categoryLabel]="text.status"
              [categories]="graph.categories"
              [measures]="graph.measures"
              [categoryTokens]="graph.tokens"
              [showLegend]="false"
              [emptyText]="text.byStatusEmpty"
            />
            <section
              class="flex flex-col rounded-card border border-border bg-surface lg:col-span-3"
              data-testid="breakdown-list"
              [attr.aria-labelledby]="'breakdown-' + graph.key"
            >
              <header
                class="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-5 py-4"
              >
                <h3 class="text-14 font-bold" [id]="'breakdown-' + graph.key">
                  {{ text.statusDetail }}
                </h3>
                <p class="text-13 text-text-muted" data-testid="breakdown-total">
                  {{ text.appointmentsTotal(graph.total) }}
                </p>
              </header>
              <ul class="divide-y divide-border">
                @for (row of graph.rows; track row.key) {
                  <li
                    class="grid grid-cols-[minmax(7.5rem,auto)_1fr_auto] items-center gap-4 px-5 py-3"
                    data-testid="breakdown-row"
                    [attr.data-status]="row.key"
                  >
                    <mc-status-badge [label]="row.label" [tone]="row.tone" />
                    <span
                      class="h-2 overflow-hidden rounded-pill bg-surface-muted"
                      aria-hidden="true"
                    >
                      <span
                        class="block h-full rounded-pill"
                        [style.width.%]="row.share"
                        [style.background-color]="'var(' + row.token + ')'"
                      ></span>
                    </span>
                    <span class="text-sm tabular-nums">
                      <span class="font-semibold text-text">{{ row.count }}</span>
                      <span class="text-text-muted"> · {{ text.share(row.share) }}</span>
                    </span>
                  </li>
                }
              </ul>
            </section>
          </div>
        }
        @if (trend(); as t) {
          <mc-graph-view
            data-testid="trend-graph"
            [heading]="text.trendHeading"
            [categoryLabel]="text.month"
            [categories]="t.categories"
            [measures]="t.measures"
            [emptyText]="text.trendEmpty"
          />
        }
      }
      @if (manager()) {
        <!-- EF-74 (T-63): aggregates of the no-show forecast, for the Responsable only. -->
        <mc-noshow-forecast-card class="mt-2" [doctor]="doctorFilter()" />
      }
    </div>
  `,
})
export class ActivityDashboardPage {
  /** Query params of the URL (router input binding). */
  readonly dashboard = input<string | undefined>();
  readonly period = input<string | undefined>();
  readonly start = input<string | undefined>();
  readonly end = input<string | undefined>();
  readonly doctor = input<string | undefined>();

  protected readonly text = text;
  protected readonly retryText = fr.charts.retry;
  protected readonly periods = PERIOD_KEYS;
  protected readonly skeletonCards = SKELETON_CARDS;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly describedBy = describedBy;

  private readonly api = inject(Api);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  private readonly kinds = computed(() => dashboardsOf(this.auth.user()?.roles));
  protected readonly kind = computed(() => dashboardOf(this.auth.user()?.roles, this.dashboard()));
  /** The choice between the dashboards of an account with several roles (D-69). */
  protected readonly kindChips = computed<readonly FilterChip<DashboardKindEnum>[]>(() =>
    this.kinds().length > 1
      ? this.kinds().map((value) => ({ value, label: text.titles[value] }))
      : [],
  );
  protected readonly showFilters = computed(() => hasPeriodFilter(this.kind()));
  protected readonly manager = computed(() => isManager(this.kind()));
  private readonly filters = computed<DashboardFilters>(() =>
    filtersFromUrl({
      period: this.period(),
      start: this.start(),
      end: this.end(),
      doctor: this.doctor(),
    }),
  );

  /** The doctor of the URL's filters, for the forecast card (EF-74). */
  protected readonly doctorFilter = computed(() => this.filters().doctor ?? null);

  protected readonly form = new FormGroup(
    {
      period: new FormControl<PeriodKeyEnum>('today', { nonNullable: true }),
      start: new FormControl('', { nonNullable: true }),
      end: new FormControl('', { nonNullable: true }),
      doctor: new FormControl('', { nonNullable: true }),
    },
    { validators: customPeriodValidator },
  );

  protected readonly board = signal<Dashboard | null>(null);
  protected readonly loading = signal(true);
  protected readonly showSkeleton = signal(false);
  protected readonly failed = signal(false);
  /** The API refused the filters (400): their fields say why. */
  protected readonly invalid = signal(false);
  protected readonly exporting = signal(false);
  protected readonly doctors = signal<readonly AgendaDoctor[]>([]);
  protected readonly doctorsFailed = signal(false);
  private requestId = 0;

  protected readonly title = computed(() => {
    const kind = this.kind();
    return kind ? text.titles[kind] : fr.apps.dashboards;
  });
  protected readonly intro = computed(() => {
    const kind = this.kind();
    return kind ? text.intro[kind] : '';
  });
  protected readonly scope = computed(() => {
    const board = this.board();
    if (!board) return '';
    const range = text.periodRange(
      board.period.label,
      formatDate(board.period.start),
      formatDate(board.period.end),
    );
    // The doctor's own dashboard names nobody; the Responsable's names the filtered doctor.
    return board.dashboard === 'manager' && board.doctor
      ? `${range} · ${text.doctorScope(`${board.doctor.first_name} ${board.doctor.last_name}`)}`
      : range;
  });
  protected readonly breakdownGraphs = computed(() =>
    (this.board()?.breakdowns ?? []).map((b) => {
      const rows = breakdownRows(b);
      return {
        key: b.key,
        label: b.label,
        ...breakdownGraph(b),
        rows,
        tokens: rows.map((row) => row.token),
        total: rows.reduce((sum, row) => sum + row.count, 0),
      };
    }),
  );
  /** Columns of the cards: 5 for the secretary, 3 for the doctor, 4 for the Responsable. */
  protected readonly gridClass = computed(() => {
    const base = 'grid gap-4 sm:grid-cols-2';
    switch (this.board()?.kpis.length ?? 0) {
      case 5:
        return `${base} lg:grid-cols-3 xl:grid-cols-5`;
      case 3:
        return `${base} lg:grid-cols-3`;
      default:
        return `${base} xl:grid-cols-4`;
    }
  });
  protected readonly look = kpiLook;

  /** Sparkline values of a card: the last months of the manager's trend, when there is one. */
  protected sparkOf(key: string): number[] {
    return kpiTrend(key, this.board()?.trend ?? []);
  }
  protected readonly trend = computed(() => {
    const trend = this.board()?.trend ?? [];
    return trend.length > 0 ? trendGraph(trend) : null;
  });

  constructor() {
    effect(() => {
      const filters = this.filters();
      const kind = this.kind();
      untracked(() => {
        // Another dashboard: never show the figures of the previous one under its title.
        if (this.board()?.dashboard !== kind) this.board.set(null);
        void this.load(filters);
      });
    });
    effect(() => {
      if (this.manager()) untracked(() => void this.loadDoctors());
    });
  }

  protected error(name: 'start' | 'end' | 'doctor'): string | null {
    return controlError(this.form.controls[name]);
  }

  async load(filters: DashboardFilters = this.filters()): Promise<void> {
    const id = ++this.requestId;
    const kind = this.kind();
    this.loading.set(true);
    this.failed.set(false);
    this.invalid.set(false);
    // The form shows these filters now, so the fields a 400 may point at already exist.
    this.resetForm(filters, null);
    const timer = setTimeout(() => {
      if (id === this.requestId) this.showSkeleton.set(true);
    }, SKELETON_DELAY_MS);
    try {
      const board = await this.api.invoke(
        dashboardsActivity,
        // Several roles: say which dashboard; otherwise the API knows it (D-69).
        {
          ...apiParams(filters, kind),
          ...(kind && this.kinds().length > 1 && { dashboard: kind }),
        },
        silentErrors(),
      );
      if (id !== this.requestId) return;
      this.board.set(board);
      this.resetForm(filters, board);
    } catch (error: unknown) {
      if (id !== this.requestId) return;
      this.board.set(null);
      const apiError = asApiError(error);
      if (apiError.status === 400) {
        this.invalid.set(true);
        applyServerErrors(this.form, apiError);
        focusFirstInvalid(this.host.nativeElement, this.injector);
      } else if (apiError.status !== 401) {
        this.failed.set(true);
      }
    } finally {
      clearTimeout(timer);
      if (id === this.requestId) {
        this.loading.set(false);
        this.showSkeleton.set(false);
      }
    }
  }

  /**
   * The form shows the filters in force: the URL's, else the period the API chose by default
   * (known once loaded), else the one already shown.
   */
  private resetForm(filters: DashboardFilters, board: Dashboard | null): void {
    this.form.reset(
      {
        period: filters.period ?? board?.period.key ?? this.form.controls.period.value,
        start: filters.start ?? '',
        end: filters.end ?? '',
        doctor: filters.doctor ?? '',
      },
      { emitEvent: false },
    );
  }

  private async loadDoctors(): Promise<void> {
    this.doctorsFailed.set(false);
    try {
      const doctors = await allPages((page) =>
        this.api.invoke(agendaDoctorsList, { page }, silentErrors()),
      );
      this.doctors.set(doctors);
      // The select is filled now: show the doctor of the URL as chosen.
      this.form.controls.doctor.setValue(this.filters().doctor ?? '', { emitEvent: false });
    } catch (error: unknown) {
      if (asApiError(error).status !== 401) this.doctorsFailed.set(true);
    }
  }

  private formFilters(): DashboardFilters {
    const value = this.form.getRawValue();
    const custom = value.period === 'custom';
    return {
      period: value.period,
      start: custom ? value.start || null : null,
      end: custom ? value.end || null : null,
      doctor: this.manager() ? value.doctor || null : null,
    };
  }

  protected apply(): void {
    this.form.updateValueAndValidity();
    this.form.markAllAsTouched();
    if (this.form.invalid) {
      focusFirstInvalid(this.host.nativeElement, this.injector);
      return;
    }
    const next = this.formFilters();
    if (sameFilters(next, this.filters())) {
      void this.load(next);
      return;
    }
    this.open(this.kind(), next);
  }

  protected chooseKind(kind: DashboardKindEnum): void {
    this.open(kind, this.filters());
  }

  /** The default dashboard stays out of the URL. */
  private open(kind: DashboardKindEnum | null, filters: DashboardFilters): void {
    const isDefault = !kind || kind === this.kinds().at(0);
    void this.router.navigate([DASHBOARDS_URL], {
      queryParams: { ...filtersToUrl(filters), ...(isDefault ? {} : { dashboard: kind }) },
    });
  }

  protected async export(): Promise<void> {
    const board = this.board();
    if (!board || this.exporting()) return;
    this.exporting.set(true);
    const fallback = `indicateurs-${board.period.start}-${board.period.end}.csv`;
    try {
      const response = await this.api.invoke$Response(
        dashboardsActivityExport,
        apiParams(this.filters(), this.kind()),
        silentErrors(),
      );
      const name = exportFileName(response.headers.get('Content-Disposition'), fallback);
      if (response.body) saveBlob(response.body, name);
      this.notifications.success(text.exported(name));
    } catch (error: unknown) {
      if (asApiError(error).status !== 401) this.notifications.error(text.exportError);
    } finally {
      this.exporting.set(false);
    }
  }
}
