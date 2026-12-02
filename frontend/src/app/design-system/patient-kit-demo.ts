import { ChangeDetectionStrategy, Component } from '@angular/core';

import { fr } from '../i18n/fr';
import { LineChart } from '../ui/charts/line-chart';
import { ChartSeries } from '../ui/charts/line-chart.model';
import { PatientIdentityBar } from '../ui/patient-identity-bar/patient-identity-bar';
import { VitalTrend } from '../ui/vital-trend/vital-trend';

/** Measures of the demo: one a month, relative to today so they stay in the 6-month window. */
function monthsAgo(months: number): string {
  const date = new Date();
  date.setMonth(date.getMonth() - months);
  return date.toISOString();
}

const SYSTOLIC = [132, 130, 136, 138, 141, 145];
const DIASTOLIC = [82, 80, 84, 86, 88, 92];
const WEIGHT = [84, 83.2, 82.5, 82.9, 81.8, 81.1];

/** Patient-record pieces of the kit (D-42): identity bar, vital-sign trend, line chart. */
@Component({
  selector: 'mc-patient-kit-demo',
  imports: [LineChart, PatientIdentityBar, VitalTrend],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-4', 'data-testid': 'patient-kit-demo' },
  template: `
    <p class="text-13 font-semibold text-text-muted">{{ text.identityDoctor }}</p>
    <mc-patient-identity-bar
      name="Youssef Amrani"
      initials="YA"
      identityLine="Homme · 42 ans"
      cin="CIN BE123456"
      fileNumber="P-2026-00012"
      phone="06 12 34 56 78"
      [coverageChips]="[{ label: 'CNSS', warning: false }]"
      [allergies]="allergies"
      nextAppointment="12/12/2026 à 10:20"
    />
    <p class="text-13 font-semibold text-text-muted">{{ text.identitySecretary }}</p>
    <mc-patient-identity-bar
      name="Youssef Amrani"
      initials="YA"
      identityLine="Homme · 42 ans"
      fileNumber="P-2026-00012"
      [coverageChips]="[{ label: 'CNSS', warning: false }]"
      [allergies]="null"
    />
    <div class="grid gap-4 md:grid-cols-3">
      <mc-vital-trend
        heading="Tension artérielle"
        seriesLabel="la tension systolique"
        unit="mmHg"
        [points]="systolic"
        display="145/92"
        [threshold]="140"
        [abnormal]="true"
      />
      <mc-vital-trend
        [heading]="text.trendNormal"
        seriesLabel="le poids"
        unit="kg"
        [points]="weight"
      />
    </div>
    <mc-line-chart
      heading="Tension artérielle"
      unit="mmHg"
      [series]="bpSeries"
      [thresholds]="[
        { value: 140, label: '140 mmHg' },
        { value: 90, label: '90 mmHg' },
      ]"
    />
  `,
})
export class PatientKitDemo {
  protected readonly text = fr.pages.designSystem;
  protected readonly allergies = [
    { label: 'Pénicillines · sévère', severe: true },
    { label: 'Arachide · modérée', severe: false },
  ];
  protected readonly systolic = SYSTOLIC.map((value, i) => ({ date: monthsAgo(5 - i), value }));
  protected readonly weight = WEIGHT.map((value, i) => ({ date: monthsAgo(5 - i), value }));
  protected readonly bpSeries: readonly ChartSeries[] = [
    {
      name: 'Systolique',
      tone: 'primary',
      points: SYSTOLIC.map((value, i) => ({ date: monthsAgo(5 - i), value })),
    },
    {
      name: 'Diastolique',
      tone: 'info',
      points: DIASTOLIC.map((value, i) => ({ date: monthsAgo(5 - i), value })),
    },
  ];
}
