import { Appointment } from '../../core/api/models/appointment';
import { AppointmentInvoice } from '../../core/api/models/appointment-invoice';
import { AppointmentStatusEnum } from '../../core/api/models/appointment-status-enum';
import { fr } from '../../i18n/fr';
import { KanbanStatus, KanbanTag } from '../../ui/kanban-view/kanban-card';
import { KanbanColumn, KanbanMove } from '../../ui/kanban-view/kanban-view.model';
import { NEW_INVOICE_URL, invoiceUrl } from '../billing/billing.model';

const text = fr.pages.waitingRoom;

export const WAITING_ROOM_URL = '/apps/waiting-room';
export const DAY_CLOSING_URL = `${WAITING_ROOM_URL}/cloture`;
/** Refresh of the board (EF-31); real-time push is Lot 3. */
export const REFRESH_MS = 10_000;
/** D-42: the waiting-time chip turns to the warning colour after 15 min. */
export const WAIT_WARNING_MINUTES = 15;

/** EF-31, §9.3: today's board, in the order of the §6.7 diagram. */
export const WAITING_COLUMNS: readonly KanbanColumn[] = [
  { key: 'confirmed', label: text.columns.confirmed, tone: 'info' },
  { key: 'arrived', label: text.columns.arrived, tone: 'accent' },
  { key: 'in_consultation', label: text.columns.in_consultation, tone: 'primary' },
  { key: 'done', label: text.columns.done, tone: 'success' },
];

/** Final statuses that leave the board (RG-13: Annulé and Absent are not waiting). */
const HIDDEN: ReadonlySet<AppointmentStatusEnum> = new Set(['cancelled', 'no_show']);

/**
 * Moves the waiting room makes: « Marquer arrivé » (Confirmé → Arrivé) and « Appeler »
 * (Arrivé → En consultation). « Terminé » is reached only through the consultation (D-47).
 */
const NEXT: Readonly<Record<string, string>> = {
  confirmed: 'arrived',
  arrived: 'in_consultation',
};

/** Appointments shown on the board: every status of the day but Annulé and Absent. */
export function boardAppointments(appointments: readonly Appointment[]): Appointment[] {
  return appointments.filter((appointment) => !HIDDEN.has(appointment.status));
}

/**
 * Column of a card. A « Planifié » appointment of today waits with the confirmed ones:
 * marking it arrived confirms it on the way (§6.7, both transitions recorded).
 */
export function columnOf(appointment: Pick<Appointment, 'status'>): string {
  return appointment.status === 'scheduled' ? 'confirmed' : appointment.status;
}

export function canDrop(move: Pick<KanbanMove<unknown>, 'from' | 'to'>): boolean {
  return NEXT[move.from] === move.to;
}

export function patientName(appointment: Pick<Appointment, 'patient'>): string {
  return `${appointment.patient.first_name} ${appointment.patient.last_name}`.trim();
}

/** Whole minutes from `from` to `to`, never negative. */
export function minutesBetween(from: string | Date, to: Date): number {
  const start = typeof from === 'string' ? Date.parse(from) : from.getTime();
  return Math.max(0, Math.floor((to.getTime() - start) / 60_000));
}

export function cardTags(appointment: Pick<Appointment, 'status'>): KanbanTag[] {
  return appointment.status === 'scheduled' ? [{ label: text.unconfirmed, tone: 'warning' }] : [];
}

/**
 * Live chip of a card (D-42: clock + duration). Waiting cards: time until the start, or
 * the delay once it is passed; Arrivé: waiting time since the arrival, warning after
 * 15 min; En consultation: time since the call. Terminé: none here (billing: `cardBilling`).
 */
export function cardChip(appointment: Appointment, now: Date): KanbanStatus | null {
  switch (columnOf(appointment)) {
    case 'confirmed': {
      const start = Date.parse(appointment.start);
      if (start >= now.getTime()) {
        const minutes = Math.ceil((start - now.getTime()) / 60_000);
        return { label: text.in(text.duration(minutes)), tone: 'neutral', clock: true };
      }
      const late = minutesBetween(appointment.start, now);
      return { label: text.late(text.duration(late)), tone: 'warning', clock: true };
    }
    case 'arrived': {
      const waited = minutesBetween(appointment.arrived_at ?? appointment.start, now);
      return {
        label: text.duration(waited),
        tone: waited > WAIT_WARNING_MINUTES ? 'warning' : 'neutral',
        clock: true,
      };
    }
    case 'in_consultation': {
      const since = minutesBetween(appointment.called_at ?? appointment.start, now);
      return { label: text.duration(since), tone: 'neutral', clock: true };
    }
    default:
      return null;
  }
}

/** A calendar row with its billing (absent for the roles that may not read billing, §3.2). */
export type BillingRow = Pick<Appointment, 'status'> & {
  readonly consultation?: string | null;
  readonly invoice?: AppointmentInvoice | null;
};

export interface CardAction {
  readonly label: string;
  readonly link: string;
  readonly queryParams: Readonly<Record<string, string>> | null;
}

export interface CardBilling {
  readonly chip: KanbanStatus;
  readonly action: CardAction | null;
}

/**
 * Billing of a « Terminé » card (EF-31, mockup SalleAttente): « Facturé » once the
 * consultation has an issued invoice; otherwise « À facturer » and, for the roles allowed
 * `billing.manage`, « Créer la facture » (new invoice from the consultation, EF-46) or
 * « Ouvrir la facture » (its draft). Null when the row carries no billing or no consultation.
 */
export function cardBilling(appointment: BillingRow, canManage: boolean): CardBilling | null {
  if (columnOf(appointment) !== 'done' || !appointment.consultation) {
    return null;
  }
  const invoice = appointment.invoice;
  if (invoice && invoice.status !== 'draft') {
    return { chip: { label: text.invoiced, tone: 'success', clock: true }, action: null };
  }
  const chip: KanbanStatus = { label: text.toInvoice, tone: 'warning', clock: true };
  if (!canManage) {
    return { chip, action: null };
  }
  const action: CardAction = invoice
    ? { label: text.openInvoice, link: invoiceUrl(invoice), queryParams: null }
    : {
        label: text.createInvoice,
        link: NEW_INVOICE_URL,
        queryParams: { consultation: appointment.consultation },
      };
  return { chip, action };
}

export interface WaitingKpis {
  /** Mean minutes between arrival and call (now for those still waiting); null: nobody. */
  readonly averageWait: number | null;
  readonly seen: number;
  readonly expected: number;
  /** Delay of the last call on its scheduled start, minutes ≥ 0; null: no call yet. */
  readonly delay: number | null;
}

/** Indicators of the mockup header, from the day's appointments. */
export function waitingKpis(appointments: readonly Appointment[], now: Date): WaitingKpis {
  const board = boardAppointments(appointments);
  const waits = board
    .filter((appointment) => appointment.arrived_at)
    .map((appointment) =>
      minutesBetween(
        appointment.arrived_at as string,
        appointment.called_at ? new Date(appointment.called_at) : now,
      ),
    );
  const called = board
    .filter((appointment) => appointment.called_at)
    .sort((a, b) => Date.parse(b.called_at as string) - Date.parse(a.called_at as string));
  const last = called[0];
  return {
    averageWait:
      waits.length > 0
        ? Math.round(waits.reduce((sum, wait) => sum + wait, 0) / waits.length)
        : null,
    seen: board.filter((appointment) => appointment.status === 'done').length,
    expected: board.length,
    delay: last ? minutesBetween(last.start, new Date(last.called_at as string)) : null,
  };
}

/** « Mardi 1 décembre 2026 » (Africa/Casablanca). */
export function longDay(now: Date): string {
  const label = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Africa/Casablanca',
  }).format(now);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Consultation opened by « Appeler » (the workspace and its creation: T-30, T-32). */
export function consultationUrl(appointment: Pick<Appointment, 'id'>): string {
  return `/apps/consultations/nouvelle?rendez-vous=${appointment.id}`;
}

export function patientUrl(appointment: Pick<Appointment, 'patient'>): string {
  return `/apps/patients/${appointment.patient.id}`;
}

/** Started appointments can be marked absent; the others not yet (RG-12). */
export function hasStarted(appointment: Pick<Appointment, 'start'>, now: Date): boolean {
  return Date.parse(appointment.start) <= now.getTime();
}
