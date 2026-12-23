import { ParamMap, Params } from '@angular/router';

import { AppointmentsCalendar$Params } from '../../core/api';
import { Appointment } from '../../core/api/models/appointment';
import { AppointmentStatusEnum } from '../../core/api/models/appointment-status-enum';
import { AvailabilityDay } from '../../core/api/models/availability-day';
import { Me } from '../../core/api/models/me';
import { SlotSuggestion } from '../../core/api/models/slot-suggestion';
import { hasRole } from '../../core/auth/roles';
import { ApiError } from '../../core/http/api-error';
import { fr } from '../../i18n/fr';
import {
  CalendarItem,
  CalendarLegendEntry,
  CalendarMode,
  CalendarTone,
} from '../../ui/calendar-view/calendar-view';
import { FilterOption } from '../../ui/control-panel/control-panel.state';
import { FilterChip } from '../../ui/filter-chips/filter-chips';
import { formatDate, formatTime } from '../../ui/format/format';
import { riskSentence } from '../../ui/risk-badge/risk-badge';
import { StatusTone } from '../../ui/status-badge/status-badge';
import { AppointmentRisk } from './noshow-forecast';

/** Pure rules of the agenda screen (T-27; EF-25 → EF-30, RG-12, RG-13, D-08, D-10). */

const text = fr.pages.agenda;

export const AGENDA_URL = '/apps/agenda';

export const STATUSES: readonly AppointmentStatusEnum[] = [
  'scheduled',
  'confirmed',
  'arrived',
  'in_consultation',
  'done',
  'no_show',
  'cancelled',
];

export function statusLabel(status: AppointmentStatusEnum): string {
  return text.statuses[status];
}

/** EF-25 « couleur par statut »: one distinct token pair per status in the calendar. */
export const STATUS_TONES: Readonly<Record<AppointmentStatusEnum, CalendarTone>> = {
  scheduled: 'neutral',
  confirmed: 'info',
  arrived: 'warning',
  in_consultation: 'primary',
  done: 'success',
  no_show: 'danger',
  cancelled: 'muted',
};

/** Legend under the calendar: every status with its colour, in workflow order. */
export const STATUS_LEGEND: readonly CalendarLegendEntry[] = STATUSES.map((status) => ({
  tone: STATUS_TONES[status],
  label: statusLabel(status),
}));

/** Colour of the status pill of the detail (the label carries the meaning). */
export const STATUS_BADGE_TONES: Readonly<Record<AppointmentStatusEnum, StatusTone>> = {
  scheduled: 'neutral',
  confirmed: 'info',
  arrived: 'warning',
  in_consultation: 'info',
  done: 'success',
  no_show: 'danger',
  cancelled: 'neutral',
};

/** RG-13: Terminé, Annulé and Absent can no longer be changed nor moved. */
export function isLocked(status: AppointmentStatusEnum): boolean {
  return status === 'done' || status === 'cancelled' || status === 'no_show';
}

/** §6.7: Planifié → Confirmé. */
export function canConfirm(status: AppointmentStatusEnum): boolean {
  return status === 'scheduled';
}

/** §6.7, EF-29: cancelling from Planifié or Confirmé only. */
export function canCancel(status: AppointmentStatusEnum): boolean {
  return status === 'scheduled' || status === 'confirmed';
}

/**
 * What the signed-in user may do in the agenda, mirroring the two rows of the matrix
 * (cahier §3.2, backend common/permissions_matrix.py): `agenda.view` (Médecin, Secrétaire,
 * Responsable read) and `appointments.manage` (Secrétaire; Médecin on their own agenda,
 * D-08). The API enforces the same rules; this only hides what would be refused.
 */
export interface AgendaRights {
  /** May create, move and cancel at least on one agenda. */
  readonly manage: boolean;
  /** Médecin: their own id (the only agenda they manage, and the default filter). */
  readonly ownDoctorId: string | null;
}

/** Several roles (D-69): the widest right of any of them. */
export function agendaRights(user: Pick<Me, 'id' | 'roles'> | null): AgendaRights {
  if (hasRole(user?.roles, 'SECRETAIRE')) return { manage: true, ownDoctorId: null };
  if (user && hasRole(user.roles, 'MEDECIN')) return { manage: true, ownDoctorId: user.id };
  return { manage: false, ownDoctorId: null };
}

/** D-08: a doctor manages their own agenda only. */
export function canManageDoctor(rights: AgendaRights, doctorId: string): boolean {
  return rights.manage && (rights.ownDoctorId === null || rights.ownDoctorId === doctorId);
}

export function canManageAppointment(
  rights: AgendaRights,
  appointment: Pick<Appointment, 'doctor' | 'status'>,
): boolean {
  return canManageDoctor(rights, appointment.doctor) && !isLocked(appointment.status);
}

/** D-10: the agenda only ever shows the patient's name and file number. */
export function patientLabel(appointment: Pick<Appointment, 'patient'>): string {
  return `${appointment.patient.first_name} ${appointment.patient.last_name}`.trim();
}

export function toCalendarItem(
  appointment: Appointment,
  rights: AgendaRights,
  showDoctor: boolean,
  risk?: AppointmentRisk,
): CalendarItem {
  const name = patientLabel(appointment);
  const detail = showDoctor
    ? `${appointment.type_label} · ${appointment.doctor_name}`
    : appointment.type_label;
  return {
    id: appointment.id,
    start: appointment.start,
    end: appointment.end,
    title: name,
    detail,
    // EF-74: the forecast's level is read with the item (a sentence, never a colour alone).
    label:
      text.itemLabel(
        name,
        formatDate(appointment.start),
        formatTime(appointment.start),
        formatTime(appointment.end),
        statusLabel(appointment.status),
      ) + (risk && risk !== 'pending' ? ` ${riskSentence(risk.level)}` : ''),
    tone: STATUS_TONES[appointment.status],
    editable: canManageAppointment(rights, appointment),
    badge: {
      label: statusLabel(appointment.status),
      tone: STATUS_BADGE_TONES[appointment.status],
    },
    ...(risk ? { risk } : {}),
  };
}

/** Status filters of the control panel (one group, OR-ed). */
export const STATUS_FILTERS: readonly FilterOption[] = STATUSES.map((status) => ({
  id: status,
  label: statusLabel(status),
  group: text.statusGroup,
}));

/**
 * Appointments shown for the control-panel state: the checked statuses (all but « Annulé »
 * when none is checked — the slot of a cancelled appointment is free, EF-29), then the
 * typed terms on the patient's name or file number (accents and case ignored).
 */
export function visibleAppointments(
  appointments: readonly Appointment[],
  statuses: readonly string[],
  terms: readonly string[],
): Appointment[] {
  const wanted = new Set(statuses.filter((id) => (STATUSES as readonly string[]).includes(id)));
  const needles = terms.map(normalize).filter(Boolean);
  return appointments.filter((appointment) => {
    const statusOk =
      wanted.size === 0 ? appointment.status !== 'cancelled' : wanted.has(appointment.status);
    if (!statusOk) return false;
    if (needles.length === 0) return true;
    const haystack = normalize(`${patientLabel(appointment)} ${appointment.patient.file_number}`);
    return needles.some((needle) => haystack.includes(needle));
  });
}

function normalize(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** Risk filter of the API (EF-74, D-68), empty = « Tous ». */
export type RiskFilter = NonNullable<AppointmentsCalendar$Params['risk']> | '';

/** Chips « Risque : Tous · Élevé · Moyen · Faible »: the levels of the risk badge. */
export const RISK_CHIPS: readonly FilterChip<RiskFilter>[] = [
  { value: '', label: text.riskFilter.all },
  { value: 'high', label: text.riskFilter.high },
  { value: 'medium', label: text.riskFilter.medium },
  { value: 'low', label: text.riskFilter.low },
];

/** Display state of the agenda kept in the URL (no business data). */
export interface AgendaViewState {
  readonly mode: CalendarMode;
  /** `YYYY-MM-DD`, empty = today. */
  readonly date: string;
  /** Doctor id, empty = every doctor. */
  readonly doctor: string;
  /** Risk level (EF-74), empty = every appointment. */
  readonly risk: RiskFilter;
}

export const AGENDA_QUERY_KEYS = {
  mode: 'mode',
  date: 'date',
  doctor: 'doctor',
  risk: 'risk',
} as const;

const MODES: readonly CalendarMode[] = ['day', 'week', 'month'];
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads the display state; anything malformed falls back to the default. */
export function parseAgendaState(params: ParamMap, defaultDoctor: string): AgendaViewState {
  const mode = params.get(AGENDA_QUERY_KEYS.mode) as CalendarMode | null;
  const date = params.get(AGENDA_QUERY_KEYS.date) ?? '';
  const doctor = params.get(AGENDA_QUERY_KEYS.doctor);
  const risk = params.get(AGENDA_QUERY_KEYS.risk);
  return {
    mode: mode && MODES.includes(mode) ? mode : 'week',
    date: DAY_PATTERN.test(date) && !Number.isNaN(Date.parse(date)) ? date : '',
    doctor:
      doctor === null
        ? defaultDoctor
        : doctor === 'all' || !UUID_PATTERN.test(doctor)
          ? ''
          : doctor,
    risk: RISK_CHIPS.find((chip) => chip.value === risk)?.value ?? '',
  };
}

export function agendaQueryParams(state: AgendaViewState): Params {
  return {
    [AGENDA_QUERY_KEYS.mode]: state.mode,
    [AGENDA_QUERY_KEYS.date]: state.date || null,
    [AGENDA_QUERY_KEYS.doctor]: state.doctor || 'all',
    [AGENDA_QUERY_KEYS.risk]: state.risk || null,
  };
}

/** « 12/12/2026 à 10:20 » (EF-27 suggestions). */
export function suggestionLabel(slot: Pick<SlotSuggestion, 'start'>): string {
  return text.suggestion(formatDate(slot.start), formatTime(slot.start));
}

/** EF-27: the 3 next free slots sent with a 409 conflict (none for other 409s). */
export function conflictSuggestions(error: ApiError): SlotSuggestion[] {
  const value = error.extra['suggestions'];
  if (!Array.isArray(value)) return [];
  return value.filter(
    (slot): slot is SlotSuggestion =>
      typeof slot === 'object' &&
      slot !== null &&
      typeof (slot as SlotSuggestion).start === 'string' &&
      typeof (slot as SlotSuggestion).end === 'string',
  );
}

/** A 409 with slot suggestions: the slot itself is refused (EF-27). */
export function isSlotConflict(error: ApiError): boolean {
  return error.status === 409 && Array.isArray(error.extra['suggestions']);
}

/** « Rendez-vous de X déplacé au 12/12 à 10:20. » (cahier §9.4 example). */
export function movedMessage(name: string, start: string): string {
  return text.moved(name, formatDate(start).slice(0, 5), formatTime(start));
}

/** Minutes of an appointment. */
export function durationOf(appointment: Pick<Appointment, 'start' | 'end'>): number {
  return Math.round((Date.parse(appointment.end) - Date.parse(appointment.start)) / 60_000);
}

/**
 * EF-25, « Tous les médecins »: a time is greyed only when no doctor can take it. Opening
 * hours, break and clinic closures are the same for every doctor and only a leave differs,
 * so a day is open with the clinic hours as soon as one doctor works it.
 */
export function mergeAvailability(
  perDoctor: readonly (readonly AvailabilityDay[])[],
): AvailabilityDay[] {
  const [first = [], ...others] = perDoctor;
  return first.map(
    (day, index) =>
      [day, ...others.map((days) => days[index])].find((one) => one && one.open.length > 0) ?? day,
  );
}
