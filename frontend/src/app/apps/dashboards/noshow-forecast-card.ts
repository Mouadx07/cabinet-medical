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

import { Api, predictionsNoshowSummary } from '../../core/api';
import { NoShowSummary } from '../../core/api/models/no-show-summary';
import { NoShowWeek } from '../../core/api/models/no-show-week';
import { asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { SECONDARY_BUTTON_CLASS } from '../../ui/buttons/button-classes';
import { GraphView } from '../../ui/charts/graph-view';
import { GraphMeasure } from '../../ui/charts/graph-view.model';
import { formatDate } from '../../ui/format/format';
import { KpiCard } from '../../ui/kpi-card/kpi-card';
import { ListView } from '../../ui/list-view/list-view';
import { ListColumn } from '../../ui/list-view/list-view.model';
import { SKELETON_DELAY_MS } from '../../ui/states/loading';

const text = fr.pages.dashboards.noshow;
/** The coming days of the card: today and the 6 next (the API's default period). */
export const FORECAST_DAYS = 7;

const WEEK_COLUMNS: readonly ListColumn<NoShowWeek>[] = [
  { key: 'week_start', label: text.week, type: 'date' },
  { key: 'appointments', label: text.appointments, type: 'number' },
  { key: 'predicted', label: text.weekPredicted, type: 'number' },
  { key: 'actual', label: text.weekActual, type: 'number' },
];

/** « 0,59 »: an AUC with two decimals. */
export function formatAuc(value: number | undefined): string {
  return value === undefined ? '—' : value.toFixed(2).replace('.', ',');
}

function sum(values: readonly number[]): number {
  return Math.round(values.reduce((total, value) => total + value, 0) * 100) / 100;
}

type CardState = 'loading' | 'error' | 'unavailable' | 'ready';

/**
 * « Prévision des absences » of the Responsable's dashboard (EF-74, D-65 (6): aggregates
 * only). Expected absences (Σ probabilities) for the 7 coming days, predicted vs actual
 * absences per week on the model's held-out test window, every indicator with its formula on
 * hover (EF-55), and the model's date and AUC against the baseline. States (§9.4): skeleton,
 * « Prévision indisponible » (no model: neutral), error with « Réessayer », no upcoming
 * appointment (empty graph).
 */
@Component({
  selector: 'mc-noshow-forecast-card',
  imports: [GraphView, KpiCard, ListView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3', 'data-testid': 'noshow-card' },
  template: `
    <header>
      <h2 class="font-display text-lg font-extrabold text-text" id="noshow-heading">
        {{ text.heading }}
      </h2>
      <p class="mt-1 text-13 text-text-muted">{{ text.intro }}</p>
    </header>
    <section aria-labelledby="noshow-heading" [attr.aria-busy]="state() === 'loading'">
      @switch (state()) {
        @case ('loading') {
          @if (showSkeleton()) {
            <div class="grid gap-4 sm:grid-cols-3" data-testid="noshow-skeleton" aria-hidden="true">
              @for (i of skeleton; track i) {
                <div class="h-36 animate-pulse rounded-card bg-surface-muted"></div>
              }
            </div>
          }
        }
        @case ('error') {
          <div
            role="alert"
            class="flex flex-col items-start gap-3 rounded-card border border-border bg-surface p-5"
            data-testid="noshow-error"
          >
            <p class="text-sm font-semibold text-text">{{ text.loadError }}</p>
            <button
              type="button"
              data-testid="noshow-retry"
              [class]="secondaryClass"
              (click)="load()"
            >
              {{ text.retry }}
            </button>
          </div>
        }
        @case ('unavailable') {
          <p
            class="rounded-card border border-border bg-surface p-5 text-sm text-text-muted"
            data-testid="noshow-unavailable"
          >
            {{ message() }}
          </p>
        }
        @case ('ready') {
          <div class="flex flex-col gap-4">
            <ul class="grid gap-4 sm:grid-cols-3" data-testid="noshow-kpis">
              <li class="grid">
                <mc-kpi-card
                  key="noshow_expected"
                  [label]="text.expected(days)"
                  [value]="expected()"
                  unit="count"
                  [formula]="text.expectedFormula"
                  tone="coral"
                />
              </li>
              <li class="grid">
                <mc-kpi-card
                  key="noshow_predicted"
                  [label]="text.predicted"
                  [value]="predicted()"
                  unit="count"
                  [formula]="text.predictedFormula"
                  tone="indigo"
                />
              </li>
              <li class="grid">
                <mc-kpi-card
                  key="noshow_actual"
                  [label]="text.actual"
                  [value]="actual()"
                  unit="count"
                  [formula]="text.actualFormula"
                  tone="slate"
                />
              </li>
            </ul>
            <p class="text-12 text-text-muted" data-testid="noshow-upcoming">
              {{ text.appointmentsCount(upcoming()) }}
            </p>
            <div class="grid gap-4 xl:grid-cols-2">
              <mc-graph-view
                data-testid="noshow-days"
                initialType="bar"
                [heading]="text.daysHeading"
                [categoryLabel]="text.day"
                [categories]="dayLabels()"
                [measures]="dayMeasures()"
                [showLegend]="false"
                [emptyText]="text.daysEmpty"
              />
              <mc-list-view
                data-testid="noshow-weeks"
                [caption]="text.weeksCaption"
                [columns]="weekColumns"
                [rows]="weeks()"
                [rowId]="weekId"
                [rowLabel]="weekLabel"
                [emptyTitle]="text.weeksEmpty"
              />
            </div>
            <p class="text-12 text-text-muted" data-testid="noshow-model">{{ modelLine() }}</p>
          </div>
        }
      }
    </section>
  `,
})
export class NoShowForecastCard {
  /** The doctor filter of the dashboard (`null`: every doctor). */
  readonly doctor = input<string | null>(null);

  protected readonly text = text;
  protected readonly days = FORECAST_DAYS;
  protected readonly skeleton = [0, 1, 2];
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly weekColumns = WEEK_COLUMNS;
  protected readonly weekId = (week: NoShowWeek): string => week.week_start;
  protected readonly weekLabel = (week: NoShowWeek): string =>
    `${text.week} ${formatDate(week.week_start)}`;

  private readonly api = inject(Api);
  protected readonly state = signal<CardState>('loading');
  protected readonly showSkeleton = signal(false);
  private readonly summary = signal<NoShowSummary | null>(null);
  private request = 0;

  protected readonly message = computed(() => this.summary()?.message ?? fr.noshow.unavailable);
  private readonly dayRows = computed(() => this.summary()?.days ?? []);
  protected readonly weeks = computed(() => this.summary()?.test_weeks ?? []);
  protected readonly expected = computed(() =>
    String(sum(this.dayRows().map((day) => day.expected_absences))),
  );
  protected readonly upcoming = computed(() =>
    this.dayRows().reduce((total, day) => total + day.appointments, 0),
  );
  protected readonly predicted = computed(() =>
    String(sum(this.weeks().map((week) => week.predicted))),
  );
  protected readonly actual = computed(() =>
    String(this.weeks().reduce((total, week) => total + week.actual, 0)),
  );
  protected readonly dayLabels = computed(() => this.dayRows().map((day) => formatDate(day.date)));
  protected readonly dayMeasures = computed<GraphMeasure[]>(() => [
    {
      key: 'expected_absences',
      label: text.expectedMeasure,
      unit: 'count',
      values: this.dayRows().map((day) => day.expected_absences),
    },
  ]);
  protected readonly modelLine = computed(() => {
    const model = this.summary()?.model;
    return model
      ? text.model(
          formatDate(model.trained_at),
          formatAuc(model.auc),
          formatAuc(model.baseline_auc),
        )
      : '';
  });

  constructor() {
    effect(() => {
      const doctor = this.doctor();
      untracked(() => void this.load(doctor));
    });
  }

  async load(doctor: string | null = this.doctor()): Promise<void> {
    const id = ++this.request;
    this.state.set('loading');
    const timer = setTimeout(() => {
      if (id === this.request) this.showSkeleton.set(true);
    }, SKELETON_DELAY_MS);
    try {
      const summary = await this.api.invoke(
        predictionsNoshowSummary,
        { period: FORECAST_DAYS, ...(doctor ? { doctor } : {}) },
        silentErrors(),
      );
      if (id !== this.request) return;
      this.summary.set(summary);
      this.state.set(summary.available ? 'ready' : 'unavailable');
    } catch (error: unknown) {
      if (id !== this.request) return;
      this.summary.set(null);
      // 401: the session-expired modal takes over (nothing drawn here meanwhile).
      if (asApiError(error).status !== 401) this.state.set('error');
    } finally {
      clearTimeout(timer);
      if (id === this.request) this.showSkeleton.set(false);
    }
  }
}
