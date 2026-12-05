import { ChangeDetectionStrategy, Component } from '@angular/core';
import { LucideBanknote, LucideCalendarDays, LucideTimer, LucideUserX } from '@lucide/angular';

import { GraphView } from '../ui/charts/graph-view';
import { GraphMeasure } from '../ui/charts/graph-view.model';
import { KpiCard } from '../ui/kpi-card/kpi-card';

const MONTHS = ['juil. 2026', 'août 2026', 'sept. 2026', 'oct. 2026', 'nov. 2026', 'déc. 2026'];

/** Dashboard pieces of the kit (EF-52 → EF-55): indicator cards and the graph view. */
@Component({
  selector: 'mc-dashboard-kit-demo',
  imports: [GraphView, KpiCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-4', 'data-testid': 'dashboard-kit-demo' },
  template: `
    <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <mc-kpi-card
        key="appointments_planned"
        label="Rendez-vous planifiés"
        value="120"
        unit="count"
        formula="Rendez-vous dont la date est dans la période, hors « Annulé »"
        tone="teal"
        [icon]="icons.calendar"
        [trend]="appointments"
      />
      <mc-kpi-card
        key="no_show_rate"
        label="Taux d’absence"
        value="12.5"
        unit="percent"
        formula="Absents ÷ (Terminés + Absents)"
        [numerator]="5"
        [denominator]="40"
        tone="coral"
        [icon]="icons.absent"
      />
      <mc-kpi-card
        key="revenue"
        label="Chiffre d’affaires facturé"
        value="24500.00"
        unit="amount"
        formula="Factures émises − avoirs émis, par date d’émission"
        tone="green"
        [icon]="icons.revenue"
        [trend]="revenue"
      />
      <mc-kpi-card
        key="average_wait"
        label="Attente moyenne"
        [value]="null"
        unit="minutes"
        formula="Moyenne de (heure d’appel − heure d’arrivée)"
        tone="amber"
        [icon]="icons.wait"
      />
    </div>
    <mc-graph-view
      heading="Évolution mensuelle"
      categoryLabel="Mois"
      [categories]="months"
      [measures]="measures"
    />
  `,
})
export class DashboardKitDemo {
  protected readonly months = MONTHS;
  protected readonly icons = {
    calendar: LucideCalendarDays,
    absent: LucideUserX,
    revenue: LucideBanknote,
    wait: LucideTimer,
  };
  protected readonly appointments = [96, 88, 104, 112, 110, 120];
  protected readonly revenue = [19800, 17600, 21400, 23000, 22000, 24500];
  protected readonly measures: readonly GraphMeasure[] = [
    {
      key: 'appointments',
      label: 'Rendez-vous planifiés',
      unit: 'count',
      values: this.appointments,
    },
    {
      key: 'revenue',
      label: 'Chiffre d’affaires facturé',
      unit: 'amount',
      values: this.revenue,
    },
  ];
}
