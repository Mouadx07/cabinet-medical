import { Act } from '../../../core/api/models/act';
import { AppointmentType } from '../../../core/api/models/appointment-type';
import { ClinicSettings } from '../../../core/api/models/clinic-settings';
import { Closure } from '../../../core/api/models/closure';
import { DoctorDetail } from '../../../core/api/models/doctor-detail';
import { OpeningHours } from '../../../core/api/models/opening-hours';
import { WeekdayEnum } from '../../../core/api/models/weekday-enum';
import { ReimbursementRule } from '../../../core/api/models/reimbursement-rule';

/** Fictitious settings of the tests (API shapes of `/api/settings/...`). */
export function aClinic(overrides: Partial<ClinicSettings> = {}): ClinicSettings {
  return {
    id: 'clinic-1',
    name: 'Cabinet Al Amal',
    address: '12 rue Ibn Sina, Rabat',
    phone: '0537123456',
    document_mentions: '',
    logo: null,
    updated_at: '2026-12-01T09:00:00Z',
    version: 2,
    ...overrides,
  };
}

const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];

export function aWeek(open: Partial<OpeningHours> = {}): OpeningHours[] {
  return DAYS.map((label, weekday) => ({
    id: `day-${weekday}`,
    weekday: weekday as WeekdayEnum,
    weekday_label: label,
    is_open: false,
    start: null,
    end: null,
    break_start: null,
    break_end: null,
    version: 1,
    ...(weekday === 0 ? open : {}),
  }));
}

export function anAct(overrides: Partial<Act> = {}): Act {
  return {
    id: 'act-1',
    code: 'CS',
    label: 'Consultation simple',
    price: '250.00',
    is_active: true,
    updated_at: '2026-12-01T09:00:00Z',
    version: 1,
    ...overrides,
  };
}

export function aType(overrides: Partial<AppointmentType> = {}): AppointmentType {
  return {
    id: 'type-1',
    label: 'Contrôle',
    default_duration: 15,
    color: 'green',
    default_act: null,
    default_act_label: null,
    is_active: true,
    updated_at: '2026-12-01T09:00:00Z',
    version: 1,
    ...overrides,
  };
}

export function aClosure(overrides: Partial<Closure> = {}): Closure {
  return {
    id: 'closure-1',
    kind: 'closure',
    start_date: '2027-02-01',
    end_date: '2027-02-02',
    reason: 'Travaux',
    doctor: null,
    doctor_name: null,
    is_active: true,
    created_at: '2026-12-01T09:00:00Z',
    updated_at: '2026-12-01T09:00:00Z',
    version: 1,
    ...overrides,
  };
}

export function aDoctor(overrides: Partial<DoctorDetail> = {}): DoctorDetail {
  return {
    id: 'doc-1',
    full_name: 'Karim Benali',
    email: 'k.benali@medicab.test',
    is_active: true,
    inpe: '',
    has_signature: false,
    has_stamp: false,
    signature: null,
    stamp: null,
    version: null,
    ...overrides,
  };
}

/** A DRF page of `rows`. */
export function aPage<T>(rows: T[]): { count: number; next: null; previous: null; results: T[] } {
  return { count: rows.length, next: null, previous: null, results: rows };
}

export function aRule(overrides: Partial<ReimbursementRule> = {}): ReimbursementRule {
  return {
    id: 'rule-1',
    act: 'act-1',
    act_code: 'CS',
    act_label: 'Consultation simple',
    act_price: '250.00',
    organism: 'CNSS',
    organism_label: 'CNSS',
    base: '80.00',
    rate: '70.00',
    ald_rate: '100.00',
    to_verify: true,
    is_active: true,
    updated_at: '2026-12-01T09:00:00Z',
    version: 1,
    ...overrides,
  };
}
