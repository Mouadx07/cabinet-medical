import { Dashboard } from '../../../core/api/models/dashboard';
import { Kpi } from '../../../core/api/models/kpi';
import { SystemHealth } from '../../../core/api/models/system-health';

export const ACTIVITY_URL = '/api/dashboards/activity';
export const EXPORT_URL = '/api/dashboards/activity/export';
export const HEALTH_URL = '/api/dashboards/system-health';
export const DOCTORS_URL = '/api/agenda/doctors';
export const DOCTOR_ID = '6f1c2a54-0d3e-4b7a-9a51-2f8e6b1c9d01';

function kpi(key: string, label: string, unit: Kpi['unit'], value: string | null): Kpi {
  return {
    key,
    label,
    unit,
    value,
    formula: `Formule de ${label}`,
    numerator: null,
    denominator: null,
  };
}

export function aSecretaryBoard(overrides: Partial<Dashboard> = {}): Dashboard {
  return {
    dashboard: 'secretary',
    period: { key: 'today', label: 'Aujourd’hui', start: '2026-12-05', end: '2026-12-05' },
    doctor: null,
    kpis: [
      kpi('appointments_today', 'Rendez-vous du jour', 'count', '12'),
      kpi('waiting_room', 'Salle d’attente', 'count', '3'),
      kpi('collected_today', 'Encaissements du jour', 'amount', '1250.00'),
      kpi('unpaid', 'Impayés', 'amount', '400.00'),
      kpi('unpaid_invoices', 'Factures impayées', 'count', '2'),
    ],
    breakdowns: [
      {
        key: 'appointments_by_status',
        label: 'Rendez-vous du jour par statut',
        items: [
          { key: 'scheduled', label: 'Planifié', count: 5 },
          { key: 'arrived', label: 'Arrivé', count: 3 },
          { key: 'done', label: 'Terminé', count: 4 },
          { key: 'cancelled', label: 'Annulé', count: 0 },
        ],
      },
    ],
    trend: [],
    ...overrides,
  };
}

export function aDoctorBoard(overrides: Partial<Dashboard> = {}): Dashboard {
  return {
    dashboard: 'doctor',
    period: { key: 'today', label: 'Aujourd’hui', start: '2026-12-05', end: '2026-12-05' },
    doctor: { id: DOCTOR_ID, first_name: 'Karim', last_name: 'Bennani' },
    kpis: [
      kpi('consultations_done', 'Consultations réalisées', 'count', '7'),
      kpi('patients_seen', 'Patients vus', 'count', '6'),
      kpi('drafts_pending', 'Brouillons non finalisés', 'count', '1'),
    ],
    breakdowns: [],
    trend: [],
    ...overrides,
  };
}

export function aManagerBoard(overrides: Partial<Dashboard> = {}): Dashboard {
  return {
    dashboard: 'manager',
    period: { key: 'month', label: 'Mois en cours', start: '2026-12-01', end: '2026-12-31' },
    doctor: null,
    kpis: [
      kpi('appointments_planned', 'Rendez-vous planifiés', 'count', '120'),
      kpi('consultations_done', 'Consultations réalisées', 'count', '98'),
      {
        ...kpi('no_show_rate', 'Taux d’absence', 'percent', '12.5'),
        numerator: 5,
        denominator: 40,
      },
      kpi('cancellation_rate', 'Taux d’annulation', 'percent', '4.0'),
      kpi('revenue', 'Chiffre d’affaires facturé', 'amount', '24500.00'),
      kpi('collected', 'Encaissements', 'amount', '21000.00'),
      kpi('unpaid', 'Impayés', 'amount', '3500.00'),
      kpi('average_wait', 'Attente moyenne', 'minutes', null),
    ],
    breakdowns: [],
    trend: [
      {
        month: '2026-11',
        appointments_planned: 110,
        consultations_done: 90,
        revenue: '22000.00',
        collected: '20000.00',
      },
      {
        month: '2026-12',
        appointments_planned: 120,
        consultations_done: 98,
        revenue: '24500.00',
        collected: '21000.00',
      },
    ],
    ...overrides,
  };
}

export function aSystemHealth(overrides: Partial<SystemHealth> = {}): SystemHealth {
  return {
    services: [
      { key: 'api', label: 'API', status: 'up' },
      { key: 'database', label: 'Base de données', status: 'up' },
      { key: 'cache', label: 'Cache', status: 'up' },
      { key: 'ai', label: 'Service IA', status: 'up' },
      { key: 'ollama', label: 'Ollama', status: 'down' },
      { key: 'mail', label: 'Serveur mail', status: 'unknown' },
    ],
    version: '1.0.0-rc.1',
    last_backup_at: '2026-12-04T22:30:00Z',
    noshow_model: { available: false, message: 'Aucun modèle entraîné' },
    monitoring: { enabled: false, grafana_url: 'http://127.0.0.1:3000' },
    checked_at: '2026-12-05T09:15:00Z',
    ...overrides,
  };
}
