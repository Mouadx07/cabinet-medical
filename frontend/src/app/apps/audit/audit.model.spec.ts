import { convertToParamMap } from '@angular/router';

import { AuditEvent } from '../../core/api/models/audit-event';
import {
  AUDIT_PANEL_FILTERS,
  NO_FILTERS,
  auditColumns,
  auditListParams,
  detailsText,
  exportFileName,
  filtersFromUrl,
  filtersToUrl,
  hasFilters,
  resourceText,
} from './audit.model';

const ACTOR = '11111111-2222-3333-4444-555555555555';

function anEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: 1,
    created_at: '2026-12-05T09:30:00Z',
    actor: { id: ACTOR, name: 'Nadia Ouazzani' },
    actor_role: 'SECRETAIRE',
    action: 'patient.create',
    action_label: 'Création de patient',
    resource_type: 'patients.patient',
    resource_id: 'abc',
    ip: '10.0.0.1',
    request_id: 'req-1',
    result: 'success',
    details: {},
    ...overrides,
  };
}

describe('audit.model (EF-59)', () => {
  it('test_ef59_url_filters_are_read_and_malformed_ones_dropped', () => {
    const filters = filtersFromUrl(
      convertToParamMap({
        actor: ACTOR,
        action: 'login.failure',
        resource: 'patients.patient',
        from: '2026-11-01',
        to: '2026-11-30',
      }),
    );
    expect(filters).toEqual({
      actor: ACTOR,
      action: 'login.failure',
      resource: 'patients.patient',
      start: '2026-11-01',
      end: '2026-11-30',
    });
    expect(
      filtersFromUrl(
        convertToParamMap({
          actor: 'not-a-uuid',
          action: 'drop.table',
          resource: 'x; DROP',
          from: '2026-11-30',
          to: '2026-11-01',
        }),
      ),
    ).toEqual({ ...NO_FILTERS, start: '2026-11-30' });
  });

  it('test_ef59_filters_round_trip_through_the_url_and_reset_the_page', () => {
    const params = filtersToUrl({ ...NO_FILTERS, action: 'data.export', start: '2026-12-01' });
    expect(params).toEqual({
      actor: null,
      action: 'data.export',
      resource: null,
      from: '2026-12-01',
      to: null,
      page: null,
    });
    expect(hasFilters(NO_FILTERS)).toBe(false);
    expect(hasFilters({ ...NO_FILTERS, actor: ACTOR })).toBe(true);
  });

  it('test_ef59_list_params_combine_form_result_and_resource_search', () => {
    const params = auditListParams(
      { page: 2, filters: [AUDIT_PANEL_FILTERS[2].id], search: ['  abc-123 '] },
      {
        actor: ACTOR,
        action: 'invoice.issue',
        resource: 'billing.invoice',
        start: '2026-12-01',
        end: '2026-12-05',
      },
    );
    expect(params).toEqual({
      page: 2,
      result: 'denied',
      resource_id: 'abc-123',
      actor: ACTOR,
      action: 'invoice.issue',
      resource_type: 'billing.invoice',
      date_from: '2026-12-01',
      date_to: '2026-12-05',
    });
    expect(auditListParams({ page: 1, filters: [], search: [] }, NO_FILTERS)).toEqual({ page: 1 });
  });

  it('test_ef59_resource_details_and_columns_are_readable', () => {
    const labels = new Map([['patients.patient', 'Patient']]);
    expect(resourceText(anEvent(), labels)).toBe('Patient · abc');
    expect(resourceText(anEvent({ resource_type: 'x.y', resource_id: '' }), labels)).toBe('x.y');
    expect(detailsText({ b: 2, a: { format: 'csv' }, c: null })).toBe(
      'a : {"format":"csv"} · b : 2 · c : null',
    );
    const columns = auditColumns(labels);
    const value = (key: string, event: AuditEvent) =>
      columns.find((column) => column.key === key)?.value?.(event);
    expect(value('actor', anEvent({ actor: null }))).toBe('Système');
    expect(value('actor_role', anEvent())).toBe('Secrétaire');
    expect(value('actor_role', anEvent({ actor_role: '' }))).toBe('');
    // D-69: every role the actor held, joined by the server.
    expect(value('actor_role', anEvent({ actor_role: 'MEDECIN+RESPONSABLE' }))).toBe(
      'Médecin + Responsable du cabinet',
    );
    expect(value('ip', anEvent({ ip: null }))).toBe('');
    expect(columns.some((column) => column.sortable)).toBe(false);
  });

  it('test_ef59_export_file_name_comes_from_the_api_or_is_dated', () => {
    expect(exportFileName('attachment; filename="journal-audit-1.csv"', '20261205')).toBe(
      'journal-audit-1.csv',
    );
    expect(exportFileName(null, '20261205')).toBe('journal-audit-20261205.csv');
  });
});
