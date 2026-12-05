import { fr } from '../../i18n/fr';
import { anAppointment } from '../agenda/testing/agenda-fixtures';
import {
  WAITING_COLUMNS,
  boardAppointments,
  canDrop,
  cardBilling,
  cardChip,
  cardTags,
  columnOf,
  consultationUrl,
  hasStarted,
  longDay,
  minutesBetween,
  waitingKpis,
} from './waiting-room.model';

const text = fr.pages.waitingRoom;
/** 10:00 in Casablanca (UTC+1 in July 2025). */
const NOW = new Date('2025-07-14T09:00:00Z');

describe('waiting-room model (EF-31, EF-32, RG-12, RG-13, D-42, D-47)', () => {
  it('test_ef31_board_columns_follow_the_status_diagram', () => {
    expect(WAITING_COLUMNS.map((column) => column.key)).toEqual([
      'confirmed',
      'arrived',
      'in_consultation',
      'done',
    ]);
    expect(WAITING_COLUMNS.map((column) => column.label)).toEqual([
      'Confirmé',
      'Arrivé',
      'En consultation',
      'Terminé',
    ]);
  });

  it('test_ef31_scheduled_card_in_confirmed_column_with_unconfirmed_tag', () => {
    const scheduled = anAppointment({ status: 'scheduled' });
    expect(columnOf(scheduled)).toBe('confirmed');
    expect(cardTags(scheduled)).toEqual([{ label: text.unconfirmed, tone: 'warning' }]);
    expect(cardTags(anAppointment({ status: 'confirmed' }))).toEqual([]);
    expect(columnOf(anAppointment({ status: 'arrived' }))).toBe('arrived');
  });

  it('test_rg13_cancelled_and_no_show_hidden', () => {
    const rows = (
      ['scheduled', 'confirmed', 'arrived', 'cancelled', 'no_show', 'done'] as const
    ).map((status, index) => anAppointment({ id: `a-${index}`, status }));
    expect(boardAppointments(rows).map((row) => row.status)).toEqual([
      'scheduled',
      'confirmed',
      'arrived',
      'done',
    ]);
  });

  it('test_ef31_can_drop_only_arrive_and_call', () => {
    expect(canDrop({ from: 'confirmed', to: 'arrived' })).toBe(true);
    expect(canDrop({ from: 'arrived', to: 'in_consultation' })).toBe(true);
    // D-47: « Terminé » only through the consultation; no skipping, no going back.
    expect(canDrop({ from: 'in_consultation', to: 'done' })).toBe(false);
    expect(canDrop({ from: 'confirmed', to: 'in_consultation' })).toBe(false);
    expect(canDrop({ from: 'arrived', to: 'confirmed' })).toBe(false);
    expect(canDrop({ from: 'done', to: 'arrived' })).toBe(false);
  });

  it('test_d42_waiting_chip_turns_warning_after_15_minutes', () => {
    const at = (minutes: number) =>
      cardChip(
        anAppointment({
          status: 'arrived',
          arrived_at: new Date(NOW.getTime() - minutes * 60_000).toISOString(),
        }),
        NOW,
      );
    expect(at(15)).toEqual({ label: '15 min', tone: 'neutral', clock: true });
    expect(at(16)).toEqual({ label: '16 min', tone: 'warning', clock: true });
    expect(at(65)?.label).toBe('1 h 05');
  });

  it('test_ef31_confirmed_chip_counts_down_then_shows_the_delay', () => {
    const before = anAppointment({ status: 'confirmed', start: '2025-07-14T09:25:00Z' });
    expect(cardChip(before, NOW)).toEqual({ label: 'dans 25 min', tone: 'neutral', clock: true });
    const late = anAppointment({ status: 'confirmed', start: '2025-07-14T08:48:00Z' });
    expect(cardChip(late, NOW)).toEqual({ label: 'retard 12 min', tone: 'warning', clock: true });
  });

  it('test_ef31_consultation_chip_counts_since_the_call_and_done_has_none', () => {
    const inConsultation = anAppointment({
      status: 'in_consultation',
      called_at: '2025-07-14T08:48:00Z',
    });
    expect(cardChip(inConsultation, NOW)?.label).toBe('12 min');
    expect(cardChip(anAppointment({ status: 'done' }), NOW)).toBeNull();
  });

  it('test_ef31_done_card_billing_chip_and_action', () => {
    // Mockup SalleAttente: « Facturé », or « À facturer » with « Créer la facture » (T-50).
    const done = (extra: object) => ({ ...anAppointment({ status: 'done' }), ...extra });
    const issued = { id: 'i-1', number: 'FAC-2026-00001', status: 'issued', status_label: 'Émise' };
    const draft = { id: 'i-2', number: null, status: 'draft', status_label: 'Brouillon' };

    expect(cardBilling(done({ consultation: 'c-1', invoice: issued }), true)).toEqual({
      chip: { label: text.invoiced, tone: 'success', clock: true },
      action: null,
    });
    expect(cardBilling(done({ consultation: 'c-1', invoice: null }), true)).toEqual({
      chip: { label: text.toInvoice, tone: 'warning', clock: true },
      action: {
        label: text.createInvoice,
        link: '/apps/billing/nouvelle',
        queryParams: { consultation: 'c-1' },
      },
    });
    expect(cardBilling(done({ consultation: 'c-1', invoice: draft }), true)?.action).toEqual({
      label: text.openInvoice,
      link: '/apps/billing/i-2',
      queryParams: null,
    });
    // Without billing.manage: the chip only.
    expect(cardBilling(done({ consultation: 'c-1', invoice: null }), false)?.action).toBeNull();
    // Fields absent (role without billing), no consultation, or not « Terminé »: nothing.
    expect(cardBilling(done({}), true)).toBeNull();
    expect(cardBilling(done({ consultation: null, invoice: null }), true)).toBeNull();
    expect(
      cardBilling(
        { ...anAppointment({ status: 'arrived' }), consultation: 'c-1', invoice: null },
        true,
      ),
    ).toBeNull();
  });

  it('test_ef31_kpis_average_wait_seen_and_delay', () => {
    const rows = [
      // Waited 10 min, called 5 min after its start.
      anAppointment({
        id: 'a-1',
        status: 'done',
        start: '2025-07-14T07:00:00Z',
        arrived_at: '2025-07-14T06:55:00Z',
        called_at: '2025-07-14T07:05:00Z',
      }),
      // Still waiting for 20 min at NOW.
      anAppointment({ id: 'a-2', status: 'arrived', arrived_at: '2025-07-14T08:40:00Z' }),
      // Last call: 12 min late.
      anAppointment({
        id: 'a-3',
        status: 'in_consultation',
        start: '2025-07-14T08:30:00Z',
        arrived_at: '2025-07-14T08:30:00Z',
        called_at: '2025-07-14T08:42:00Z',
      }),
      anAppointment({ id: 'a-4', status: 'confirmed' }),
      anAppointment({ id: 'a-5', status: 'cancelled' }),
    ];
    expect(waitingKpis(rows, NOW)).toEqual({ averageWait: 14, seen: 1, expected: 4, delay: 12 });
    expect(waitingKpis([anAppointment({ status: 'confirmed' })], NOW)).toEqual({
      averageWait: null,
      seen: 0,
      expected: 1,
      delay: null,
    });
  });

  it('test_ef31_delay_is_never_negative', () => {
    const early = anAppointment({
      status: 'in_consultation',
      start: '2025-07-14T09:00:00Z',
      called_at: '2025-07-14T08:55:00Z',
    });
    expect(waitingKpis([early], NOW).delay).toBe(0);
    expect(text.delayValue(0)).toBe('À l’heure');
    expect(minutesBetween('2025-07-14T09:30:00Z', NOW)).toBe(0);
  });

  it('test_rg12_has_started_only_from_the_start_time', () => {
    expect(hasStarted(anAppointment({ start: '2025-07-14T09:00:00Z' }), NOW)).toBe(true);
    expect(hasStarted(anAppointment({ start: '2025-07-14T09:05:00Z' }), NOW)).toBe(false);
  });

  it('test_ef31_labels_day_and_consultation_url', () => {
    expect(longDay(new Date('2026-12-01T10:00:00Z'))).toBe('Mardi 1 décembre 2026');
    expect(consultationUrl({ id: 'a-9' })).toBe('/apps/consultations/nouvelle?rendez-vous=a-9');
  });
});
