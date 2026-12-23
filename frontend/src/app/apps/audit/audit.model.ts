import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import { ParamMap, Params } from '@angular/router';

import { AuditEventsList$Params } from '../../core/api/fn/audit/audit-events-list';
import { AuditActionEnum } from '../../core/api/models/audit-action-enum';
import { AuditEvent } from '../../core/api/models/audit-event';
import { AuditFacetResource } from '../../core/api/models/audit-facet-resource';
import { AuditResultEnum } from '../../core/api/models/audit-result-enum';
import { RoleEnum } from '../../core/api/models/role-enum';
import { fr } from '../../i18n/fr';
import { ControlPanelState, FilterOption } from '../../ui/control-panel/control-panel.state';
import { ListColumn, StatusOption } from '../../ui/list-view/list-view.model';
import { formatDateTime } from '../../ui/format/format';

const text = fr.pages.audit;

export const AUDIT_URL = '/apps/audit';

// --- Filters of the form (EF-59: user, action, resource, period), kept in the URL ------------

/** Query-string keys of the form's filters; the control panel owns q / filter / page. */
export const AUDIT_QUERY_KEYS = {
  actor: 'actor',
  action: 'action',
  resource: 'resource',
  start: 'from',
  end: 'to',
} as const;

export interface AuditFilters {
  readonly actor: string | null;
  readonly action: AuditActionEnum | null;
  readonly resource: string | null;
  readonly start: string | null;
  readonly end: string | null;
}

export const NO_FILTERS: AuditFilters = {
  actor: null,
  action: null,
  resource: null,
  start: null,
  end: null,
};

export const AUDIT_ACTIONS = Object.keys(text.actions) as AuditActionEnum[];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const RESOURCE = /^[a-z0-9_.]{1,64}$/;

/** Reads the form's filters from the URL; anything malformed is dropped, never sent. */
export function filtersFromUrl(params: ParamMap): AuditFilters {
  const pick = (key: string, valid: (value: string) => boolean): string | null => {
    const value = params.get(key);
    return value && valid(value) ? value : null;
  };
  const start = pick(AUDIT_QUERY_KEYS.start, (v) => ISO_DATE.test(v));
  const end = pick(AUDIT_QUERY_KEYS.end, (v) => ISO_DATE.test(v));
  return {
    actor: pick(AUDIT_QUERY_KEYS.actor, (v) => UUID.test(v)),
    action: pick(AUDIT_QUERY_KEYS.action, (v) =>
      AUDIT_ACTIONS.includes(v as AuditActionEnum),
    ) as AuditActionEnum | null,
    resource: pick(AUDIT_QUERY_KEYS.resource, (v) => RESOURCE.test(v)),
    start,
    end: start && end && end < start ? null : end,
  };
}

/** URL params of the form's filters (empty ones removed) and back to the first page. */
export function filtersToUrl(filters: AuditFilters): Params {
  return {
    [AUDIT_QUERY_KEYS.actor]: filters.actor || null,
    [AUDIT_QUERY_KEYS.action]: filters.action || null,
    [AUDIT_QUERY_KEYS.resource]: filters.resource || null,
    [AUDIT_QUERY_KEYS.start]: filters.start || null,
    [AUDIT_QUERY_KEYS.end]: filters.end || null,
    page: null,
  };
}

export const hasFilters = (filters: AuditFilters): boolean =>
  Object.values(filters).some((value) => !!value);

/** « Du » ≤ « Au » (both optional). */
export const periodValidator: ValidatorFn = (group: AbstractControl): ValidationErrors | null => {
  const start = group.get('start');
  const end = group.get('end');
  if (!start || !end) return null;
  const wrong = !!start.value && !!end.value && end.value < start.value;
  const errors = { ...(end.errors ?? {}) };
  delete errors['order'];
  if (wrong) errors['order'] = text.endBeforeStart;
  end.setErrors(Object.keys(errors).length > 0 ? errors : null);
  return null;
};

// --- Control panel: result filter and resource-id search --------------------------------------

const RESULT_PREFIX = 'result:';
export const AUDIT_RESULTS: readonly AuditResultEnum[] = [
  'success',
  'failure',
  'denied',
  'rejected',
];

/** One value per API parameter: the result filters are exclusive. */
export const AUDIT_PANEL_FILTERS: readonly FilterOption[] = AUDIT_RESULTS.map((result) => ({
  id: RESULT_PREFIX + result,
  label: text.results[result],
  group: text.resultGroup,
  exclusive: true,
}));

/** API query of the list (and, without the page, of the CSV export). */
export function auditListParams(
  state: Pick<ControlPanelState, 'filters' | 'search' | 'page'>,
  filters: AuditFilters,
): AuditEventsList$Params {
  const params: AuditEventsList$Params = { page: state.page };
  const result = state.filters.find((id) => id.startsWith(RESULT_PREFIX));
  if (result) params.result = result.slice(RESULT_PREFIX.length) as AuditResultEnum;
  const term = state.search.at(-1)?.trim();
  if (term) params.resource_id = term.slice(0, 64);
  if (filters.actor) params.actor = filters.actor;
  if (filters.action) params.action = filters.action;
  if (filters.resource) params.resource_type = filters.resource;
  if (filters.start) params.date_from = filters.start;
  if (filters.end) params.date_to = filters.end;
  return params;
}

// --- Columns (read only: no row link, no action) ----------------------------------------------

export const AUDIT_RESULT_STATUSES: Readonly<Record<AuditResultEnum, StatusOption>> = {
  success: { label: text.results.success, tone: 'success' },
  failure: { label: text.results.failure, tone: 'warning' },
  denied: { label: text.results.denied, tone: 'danger' },
  rejected: { label: text.results.rejected, tone: 'warning' },
};

/** « MEDECIN+RESPONSABLE », every role the actor held (D-69), in French. */
export const actorRoleLabel = (actorRole: string): string =>
  actorRole
    .split('+')
    .map((role) => (role in fr.shell.roles ? fr.shell.roles[role as RoleEnum] : role))
    .join(' + ');

/** « Patient · 3f2a… » with the label of the resource type when the API gave one. */
export function resourceText(
  event: Pick<AuditEvent, 'resource_type' | 'resource_id'>,
  labels: ReadonlyMap<string, string>,
): string {
  const type = event.resource_type ? (labels.get(event.resource_type) ?? event.resource_type) : '';
  return [type, event.resource_id].filter(Boolean).join(' · ');
}

/** Non-clinical details (EF-57) as « clé : valeur » pairs, nested values as JSON. */
export function detailsText(details: AuditEvent['details']): string {
  return Object.keys(details)
    .sort()
    .map((key) => {
      const value = details[key];
      const shown = value !== null && typeof value === 'object' ? JSON.stringify(value) : value;
      return `${key} : ${String(shown)}`;
    })
    .join(' · ');
}

export function auditColumns(
  resourceLabels: ReadonlyMap<string, string>,
): readonly ListColumn<AuditEvent>[] {
  return [
    { key: 'created_at', label: text.columns.createdAt, type: 'datetime' },
    {
      key: 'actor',
      label: text.columns.actor,
      value: (event) => event.actor?.name ?? text.systemActor,
    },
    {
      key: 'actor_role',
      label: text.columns.role,
      muted: true,
      value: (event) => actorRoleLabel(event.actor_role ?? ''),
    },
    { key: 'action', label: text.columns.action, value: (event) => event.action_label },
    {
      key: 'resource',
      label: text.columns.resource,
      value: (event) => resourceText(event, resourceLabels),
    },
    { key: 'ip', label: text.columns.ip, muted: true, value: (event) => event.ip ?? '' },
    {
      key: 'result',
      label: text.columns.result,
      type: 'status',
      statuses: AUDIT_RESULT_STATUSES,
    },
    {
      key: 'details',
      label: text.columns.details,
      muted: true,
      value: (event) => detailsText(event.details),
    },
  ];
}

export const resourceLabelMap = (rows: readonly AuditFacetResource[]): Map<string, string> =>
  new Map(rows.map((row) => [row.value, row.label]));

export const auditRowLabel = (event: AuditEvent): string =>
  text.rowLabel(event.action_label, formatDateTime(event.created_at));

/** `journal-audit-20261205-101500.csv` from Content-Disposition, or a dated fallback. */
export function exportFileName(disposition: string | null, today: string): string {
  const match = disposition ? /filename="?([^";]+)"?/i.exec(disposition) : null;
  return match ? match[1] : `journal-audit-${today}.csv`;
}
