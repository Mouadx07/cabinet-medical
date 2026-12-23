import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import {
  LucideBanknote,
  LucideCalendarDays,
  LucideCalendarX,
  LucideFilePen,
  LucideFileText,
  LucideIconInput,
  LucideReceipt,
  LucideStethoscope,
  LucideTimer,
  LucideUserCheck,
  LucideUserX,
  LucideUsers,
  LucideWallet,
} from '@lucide/angular';

import { DashboardsActivity$Params } from '../../core/api/fn/dashboards/dashboards-activity';
import { AppointmentStatusEnum } from '../../core/api/models/appointment-status-enum';
import { Breakdown } from '../../core/api/models/breakdown';
import { DashboardKindEnum } from '../../core/api/models/dashboard-kind-enum';
import { PeriodKeyEnum } from '../../core/api/models/period-key-enum';
import { RoleEnum } from '../../core/api/models/role-enum';
import { TrendPoint } from '../../core/api/models/trend-point';
import { HeldRoles } from '../../core/auth/roles';
import { fr } from '../../i18n/fr';
import { GraphMeasure } from '../../ui/charts/graph-view.model';
import { KpiTone } from '../../ui/kpi-card/kpi-card.model';
import { StatusTone } from '../../ui/status-badge/status-badge';
import { STATUS_BADGE_TONES } from '../agenda/agenda.model';

const text = fr.pages.dashboards;

export const DASHBOARDS_URL = '/apps/dashboards';

/** Periods of the filter, in menu order (EF-54). */
export const PERIOD_KEYS: readonly PeriodKeyEnum[] = [
  'today',
  '7d',
  '30d',
  'month',
  'year',
  'custom',
];

/**
 * The activity dashboard of each role (§3.2 « Tableau de bord de son activité »). The
 * Administrateur has none: its dashboard is the system health (EF-56, D-02).
 */
export const DASHBOARD_OF_ROLE: Readonly<Partial<Record<RoleEnum, DashboardKindEnum>>> = {
  SECRETAIRE: 'secretary',
  MEDECIN: 'doctor',
  RESPONSABLE: 'manager',
};

/** One dashboard per role held (D-69), in the order of the roles; none for the administrator. */
export function dashboardsOf(roles: HeldRoles): DashboardKindEnum[] {
  return (roles ?? []).flatMap((role) => DASHBOARD_OF_ROLE[role] ?? []);
}

/** The dashboard of the URL when the account has it, else the one of its first role. */
export function dashboardOf(roles: HeldRoles, wanted?: string): DashboardKindEnum | null {
  const kinds = dashboardsOf(roles);
  return kinds.find((kind) => kind === wanted) ?? kinds.at(0) ?? null;
}

/** The secretary's dashboard is always today (EF-52); the others take a period. */
export function hasPeriodFilter(kind: DashboardKindEnum | null): boolean {
  return kind === 'doctor' || kind === 'manager';
}

/** Only the Responsable filters by doctor and exports the CSV (EF-54, `dashboard.financial`). */
export function isManager(kind: DashboardKindEnum | null): boolean {
  return kind === 'manager';
}

/** Filters of the dashboard, as read from the URL; null means « the dashboard's default ». */
export interface DashboardFilters {
  readonly period: PeriodKeyEnum | null;
  readonly start: string | null;
  readonly end: string | null;
  readonly doctor: string | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isPeriod(value: string | undefined): value is PeriodKeyEnum {
  return !!value && (PERIOD_KEYS as readonly string[]).includes(value);
}

/** Reads the query string; a malformed value is dropped (the API default applies). */
export function filtersFromUrl(params: {
  period?: string;
  start?: string;
  end?: string;
  doctor?: string;
}): DashboardFilters {
  const period = isPeriod(params.period) ? params.period : null;
  const custom = period === 'custom';
  return {
    period,
    start: custom && params.start && DAY.test(params.start) ? params.start : null,
    end: custom && params.end && DAY.test(params.end) ? params.end : null,
    doctor: params.doctor && UUID.test(params.doctor) ? params.doctor : null,
  };
}

/** Query params of the router for these filters; null removes a key from the URL. */
export function filtersToUrl(filters: DashboardFilters): Record<string, string | null> {
  const custom = filters.period === 'custom';
  return {
    period: filters.period,
    start: custom ? filters.start : null,
    end: custom ? filters.end : null,
    doctor: filters.doctor,
  };
}

/** API params of the dashboard of `kind`: what does not apply to it is not sent. */
export function apiParams(
  filters: DashboardFilters,
  kind: DashboardKindEnum | null,
): DashboardsActivity$Params {
  const params: DashboardsActivity$Params = {};
  if (!hasPeriodFilter(kind) || !filters.period) {
    return params;
  }
  params.period = filters.period;
  if (filters.period === 'custom') {
    if (filters.start) params.start = filters.start;
    if (filters.end) params.end = filters.end;
  }
  if (isManager(kind) && filters.doctor) {
    params.doctor = filters.doctor;
  }
  return params;
}

/** Same filters, ignoring what the dashboard does not use (to skip a useless navigation). */
export function sameFilters(a: DashboardFilters, b: DashboardFilters): boolean {
  const x = filtersToUrl(a);
  const y = filtersToUrl(b);
  return Object.keys(x).every((key) => x[key] === y[key]);
}

/** A custom period needs both days, the end on or after the start (as the API checks). */
export const customPeriodValidator: ValidatorFn = (
  group: AbstractControl,
): ValidationErrors | null => {
  const period = group.get('period')?.value as string | null;
  const start = group.get('start');
  const end = group.get('end');
  if (!start || !end) return null;
  const custom = period === 'custom';
  setError(start, 'required', custom && !start.value);
  setError(end, 'required', custom && !end.value);
  setError(
    end,
    'order',
    custom && !!start.value && !!end.value && end.value < start.value ? text.endBeforeStart : null,
  );
  return null;
};

/** Adds or removes one error of a control, keeping its others (server errors included). */
function setError(control: AbstractControl, key: string, value: boolean | string | null): void {
  const errors = Object.fromEntries(
    Object.entries(control.errors ?? {}).filter(([name]) => name !== key),
  );
  if (value) {
    errors[key] = value;
  }
  control.setErrors(Object.keys(errors).length > 0 ? errors : null, { emitEvent: false });
}

const MONTH = new Intl.DateTimeFormat('fr-FR', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** « déc. 2026 » for « 2026-12 ». */
export function monthLabel(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  return MONTH.format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)));
}

/** The 12-month trend of the manager (EF-54) as graph categories and measures. */
export function trendGraph(trend: readonly TrendPoint[]): {
  categories: string[];
  measures: GraphMeasure[];
} {
  const m = text.measures;
  return {
    categories: trend.map((point) => monthLabel(point.month)),
    measures: [
      {
        key: 'appointments_planned',
        label: m.appointments_planned,
        unit: 'count',
        values: trend.map((p) => p.appointments_planned),
      },
      {
        key: 'consultations_done',
        label: m.consultations_done,
        unit: 'count',
        values: trend.map((p) => p.consultations_done),
      },
      {
        key: 'revenue',
        label: m.revenue,
        unit: 'amount',
        values: trend.map((p) => Number(p.revenue)),
      },
      {
        key: 'collected',
        label: m.collected,
        unit: 'amount',
        values: trend.map((p) => Number(p.collected)),
      },
    ],
  };
}

/** A breakdown of the API (appointments by status, EF-52) as graph categories and a measure. */
export function breakdownGraph(breakdown: Breakdown): {
  categories: string[];
  measures: GraphMeasure[];
} {
  return {
    categories: breakdown.items.map((item) => item.label),
    measures: [
      {
        key: 'count',
        label: text.appointments,
        unit: 'count',
        values: breakdown.items.map((item) => item.count),
      },
    ],
  };
}

/** The file name the API gives in Content-Disposition, or a fallback. */
export function exportFileName(disposition: string | null, fallback: string): string {
  const match = disposition ? /filename="?([^";]+)"?/i.exec(disposition) : null;
  return match ? match[1] : fallback;
}

// --- Look of the cards and of the status breakdown (D-42: our own icons, token colours) ------

export interface KpiLook {
  readonly icon: LucideIconInput;
  readonly tone: KpiTone;
}

/** Icon and tile colour of each indicator of the API (EF-52 → EF-54). */
export const KPI_LOOK: Readonly<Record<string, KpiLook>> = {
  appointments_today: { icon: LucideCalendarDays, tone: 'teal' },
  appointments_planned: { icon: LucideCalendarDays, tone: 'teal' },
  waiting_room: { icon: LucideUsers, tone: 'indigo' },
  collected_today: { icon: LucideWallet, tone: 'green' },
  collected: { icon: LucideWallet, tone: 'green' },
  unpaid: { icon: LucideReceipt, tone: 'coral' },
  unpaid_invoices: { icon: LucideFileText, tone: 'amber' },
  consultations_done: { icon: LucideStethoscope, tone: 'teal' },
  patients_seen: { icon: LucideUserCheck, tone: 'indigo' },
  drafts_pending: { icon: LucideFilePen, tone: 'amber' },
  no_show_rate: { icon: LucideUserX, tone: 'coral' },
  cancellation_rate: { icon: LucideCalendarX, tone: 'slate' },
  revenue: { icon: LucideBanknote, tone: 'green' },
  average_wait: { icon: LucideTimer, tone: 'amber' },
};

const DEFAULT_LOOK: KpiLook = { icon: LucideCalendarDays, tone: 'slate' };

export function kpiLook(key: string): KpiLook {
  return KPI_LOOK[key] ?? DEFAULT_LOOK;
}

/** Months drawn in a card's sparkline (the graph below shows all 12). */
export const SPARKLINE_MONTHS = 6;

/**
 * The last months behind a manager's card, for its sparkline: only the indicators the trend
 * of the API carries (no other series is made up).
 */
export function kpiTrend(key: string, trend: readonly TrendPoint[]): number[] {
  return trendValues(key, trend.slice(-SPARKLINE_MONTHS));
}

function trendValues(key: string, trend: readonly TrendPoint[]): number[] {
  switch (key) {
    case 'appointments_planned':
      return trend.map((p) => p.appointments_planned);
    case 'consultations_done':
      return trend.map((p) => p.consultations_done);
    case 'revenue':
      return trend.map((p) => Number(p.revenue));
    case 'collected':
      return trend.map((p) => Number(p.collected));
    default:
      return [];
  }
}

/** Colour token of each appointment status, as in the agenda (EF-25 « couleur par statut »). */
export const STATUS_COLOR_TOKENS: Readonly<Record<AppointmentStatusEnum, string>> = {
  scheduled: '--mc-tile-slate-ink',
  confirmed: '--mc-color-info',
  arrived: '--mc-color-warning',
  in_consultation: '--mc-color-primary',
  done: '--mc-color-success',
  no_show: '--mc-color-danger',
  cancelled: '--mc-color-border-strong',
};

function isStatus(key: string): key is AppointmentStatusEnum {
  return key in STATUS_COLOR_TOKENS;
}

/** One line of the status breakdown: badge, count and share of the day. */
export interface BreakdownRow {
  readonly key: string;
  readonly label: string;
  readonly count: number;
  /** Share of the total, 0 → 100 (rounded to the unit). */
  readonly share: number;
  readonly tone: StatusTone;
  readonly token: string;
}

export function breakdownRows(breakdown: Breakdown): BreakdownRow[] {
  const total = breakdown.items.reduce((sum, item) => sum + item.count, 0);
  return breakdown.items.map((item) => ({
    key: item.key,
    label: item.label,
    count: item.count,
    share: total === 0 ? 0 : Math.round((item.count / total) * 100),
    tone: isStatus(item.key) ? STATUS_BADGE_TONES[item.key] : 'neutral',
    token: isStatus(item.key) ? STATUS_COLOR_TOKENS[item.key] : '--mc-color-primary',
  }));
}
