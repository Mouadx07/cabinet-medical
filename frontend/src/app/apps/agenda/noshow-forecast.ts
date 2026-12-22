import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { LucideRotateCw } from '@lucide/angular';

import { Api, PredictionsNoshow$Params, predictionsNoshow } from '../../core/api';
import { Appointment } from '../../core/api/models/appointment';
import { NoShowForecastItem } from '../../core/api/models/no-show-forecast-item';
import { RoleEnum } from '../../core/api/models/role-enum';
import { asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { SECONDARY_BUTTON_CLASS } from '../../ui/buttons/button-classes';
import { RiskForecast } from '../../ui/risk-badge/risk-badge';

const text = fr.noshow;

/** `idle`: not asked (no right, or no upcoming appointment shown). */
export type ForecastState = 'idle' | 'loading' | 'unavailable' | 'error' | 'ready';

/** What an appointment of the agenda or the waiting room shows of its forecast. */
export type AppointmentRisk = RiskForecast | 'pending';

/** EF-74, D-65 (6): the Médecin and the Secrétaire see the forecast per appointment. */
export function canSeeForecast(role: RoleEnum | null | undefined): boolean {
  return role === 'MEDECIN' || role === 'SECRETAIRE';
}

/** Only Planifié and Confirmé appointments get a forecast (the API's own rule). */
export function isForecastable(appointment: Pick<Appointment, 'status'>): boolean {
  return appointment.status === 'scheduled' || appointment.status === 'confirmed';
}

export function toRiskForecast(item: NoShowForecastItem): RiskForecast {
  return { level: item.level, factors: item.factors.map((factor) => factor.label) };
}

/**
 * The no-show forecasts of a period (EF-74), for a page: loading, « Prévision indisponible »
 * (no model: neutral, never an error toast), error with « Réessayer », or the forecast of
 * each appointment. Only a forecast: nothing here changes an appointment (D-65 (5)).
 */
export class NoShowForecasts {
  readonly state = signal<ForecastState>('idle');
  /** The API's « Prévision indisponible : … » sentence when there is no model. */
  readonly message = signal<string>(text.unavailable);
  readonly byAppointment = signal<ReadonlyMap<string, RiskForecast>>(new Map());
  /**
   * The API said that no model is published (D-68): kept while another period loads or has
   * nothing to forecast, until a forecast is available again.
   */
  readonly noModel = signal(false);
  private last: PredictionsNoshow$Params | null = null;
  private request = 0;

  constructor(private readonly api: Api) {}

  /** What `appointment` shows: its forecast, a skeleton while loading, or nothing. */
  riskOf(appointment: Pick<Appointment, 'id' | 'status'>): AppointmentRisk | undefined {
    if (!isForecastable(appointment)) return undefined;
    if (this.state() === 'loading') return 'pending';
    return this.byAppointment().get(appointment.id);
  }

  async load(params: PredictionsNoshow$Params): Promise<void> {
    this.last = params;
    const id = ++this.request;
    this.state.set('loading');
    try {
      const answer = await this.api.invoke(predictionsNoshow, params, silentErrors());
      if (id !== this.request) return;
      this.noModel.set(!answer.available);
      if (!answer.available) {
        this.byAppointment.set(new Map());
        this.message.set(answer.message ?? text.unavailable);
        this.state.set('unavailable');
        return;
      }
      this.byAppointment.set(
        new Map((answer.results ?? []).map((item) => [item.appointment, toRiskForecast(item)])),
      );
      this.state.set('ready');
    } catch (error: unknown) {
      if (id !== this.request) return;
      this.byAppointment.set(new Map());
      // 401: the session-expired modal takes over; nothing to retry here.
      this.state.set(asApiError(error).status === 401 ? 'idle' : 'error');
    }
  }

  /** « Réessayer la prévision »: the same period again. */
  retry(): void {
    if (this.last) void this.load(this.last);
  }

  /** Nothing to forecast (no right, no upcoming appointment): no request, no line. */
  clear(): void {
    this.request++;
    this.last = null;
    this.byAppointment.set(new Map());
    this.state.set('idle');
  }
}

/**
 * The forecast's status line under the agenda or above the waiting room (§9.4): loading,
 * « Prévision indisponible » (neutral), error with « Réessayer la prévision », or the
 * reminder that it is only a forecast. Nothing when idle.
 */
@Component({
  selector: 'mc-forecast-status',
  imports: [LucideRotateCw],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @switch (state()) {
      @case ('loading') {
        <p class="text-12 text-text-muted" data-testid="forecast-loading" aria-live="polite">
          {{ text.loading }}
        </p>
      }
      @case ('unavailable') {
        <p class="text-12 text-text-muted" data-testid="forecast-unavailable">{{ message() }}</p>
      }
      @case ('error') {
        <div class="flex flex-wrap items-center gap-2" data-testid="forecast-error">
          <p role="alert" class="text-12 font-medium text-danger">{{ text.error }}</p>
          <button
            type="button"
            data-testid="forecast-retry"
            [class]="secondaryClass + ' h-8 px-3 text-13'"
            (click)="retry.emit()"
          >
            <svg lucideRotateCw [size]="14" aria-hidden="true"></svg>{{ text.retry }}
          </button>
        </div>
      }
      @case ('ready') {
        <p class="text-12 text-text-muted" data-testid="forecast-hint">{{ text.hint }}</p>
      }
    }
  `,
})
export class ForecastStatus {
  readonly state = input.required<ForecastState>();
  readonly message = input<string>(text.unavailable);
  readonly retry = output();

  protected readonly text = text;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
}
