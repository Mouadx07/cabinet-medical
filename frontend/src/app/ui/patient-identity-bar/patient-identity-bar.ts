import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { fr } from '../../i18n/fr';

/** One allergy chip (EF-20): « Pénicillines · sévère ». */
export interface AllergyChip {
  readonly label: string;
  readonly severe: boolean;
}

/**
 * Patient identity bar (D-42 signature component; patient form, consultation,
 * prescriptions): avatar, name, sex · age, CIN, file number, phone, coverage chips and the
 * red allergy chips (EF-20), then the projected main actions. Sticky at the top of its
 * scroll area, so the allergies stay in view on every clinical screen.
 *
 * `allergies` null renders no allergy chip at all: the caller passes null to non-doctors
 * (D-11, RG-30) — and while the allergies are loading.
 */
@Component({
  selector: 'mc-patient-identity-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'region',
    '[attr.aria-label]': 'text.label',
    'data-testid': 'patient-header',
    class:
      'sticky top-0 z-20 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-panel border ' +
      'border-border bg-surface px-5 py-4',
  },
  template: `
    <span
      aria-hidden="true"
      class="grid size-14 shrink-0 place-items-center rounded-card bg-primary-tint font-display text-20 font-extrabold text-primary"
      >{{ initials() }}</span
    >
    <div class="flex min-w-0 flex-col gap-1">
      <h1
        class="font-display text-24 font-extrabold tracking-tight wrap-anywhere"
        data-testid="patient-heading"
      >
        {{ name() }}
      </h1>
      <p
        class="flex flex-wrap gap-x-4 gap-y-1 text-13 text-text-muted"
        data-testid="patient-identity"
      >
        <span>{{ identityLine() }}</span>
        @if (cin()) {
          <span>{{ cin() }}</span>
        }
        <span class="tabular-nums" data-testid="patient-file-number">{{ fileNumber() }}</span>
        @if (phone()) {
          <span class="tabular-nums">{{ phone() }}</span>
        }
      </p>
      @if (nextAppointment() !== undefined) {
        <p class="text-13 text-text-muted" data-testid="patient-next-appointment">
          {{
            nextAppointment() ? text.nextAppointment(nextAppointment()!) : text.noNextAppointment
          }}
        </p>
      }
    </div>
    <ul class="flex flex-wrap gap-2" [attr.aria-label]="text.coverage">
      @for (chip of coverageChips(); track chip.label) {
        <li
          class="rounded-pill px-2.5 py-1 text-12 font-semibold"
          [class]="chip.warning ? 'bg-warning-tint text-warning' : 'bg-primary-tint text-primary'"
        >
          {{ chip.label }}
        </li>
      }
    </ul>
    @if (allergiesUnavailable()) {
      <p
        data-testid="allergy-unavailable"
        class="rounded-pill bg-danger-tint px-2.5 py-1 text-12 font-semibold text-danger"
      >
        {{ text.allergiesUnavailable }}
      </p>
    } @else if (allergies(); as chips) {
      <ul
        class="flex flex-wrap gap-2"
        [attr.aria-label]="text.allergies"
        data-testid="allergy-chips"
      >
        @for (chip of chips; track chip.label) {
          <li
            data-testid="allergy-chip"
            class="inline-flex items-center gap-1.5 rounded-pill bg-danger-tint px-2.5 py-1 text-12 font-semibold text-danger"
          >
            @if (chip.severe) {
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.5"
                aria-hidden="true"
              >
                <path d="M12 3 2 21h20zM12 10v5M12 18v.5" />
              </svg>
            }
            {{ chip.label }}
          </li>
        } @empty {
          <li
            data-testid="allergy-none"
            class="rounded-pill bg-surface-muted px-2.5 py-1 text-12 font-semibold text-text-muted"
          >
            {{ text.noAllergy }}
          </li>
        }
      </ul>
    }
    <div class="ml-auto flex flex-wrap items-center gap-2.5">
      <ng-content />
    </div>
  `,
})
export class PatientIdentityBar {
  readonly name = input.required<string>();
  readonly initials = input.required<string>();
  /** « Homme · 42 ans ». */
  readonly identityLine = input.required<string>();
  /** « CIN BE123456 », or empty. */
  readonly cin = input('');
  readonly fileNumber = input.required<string>();
  readonly phone = input('');
  readonly coverageChips = input<readonly { label: string; warning: boolean }[]>([]);
  readonly allergies = input<readonly AllergyChip[] | null>(null);
  /** True when the doctor's allergies could not be loaded: said, never silently empty. */
  readonly allergiesUnavailable = input(false);
  /** EF-18 next appointment (« 12/12/2026 à 10:20 »), null = none; undefined = not shown. */
  readonly nextAppointment = input<string | null | undefined>(undefined);

  protected readonly text = fr.identityBar;
}
