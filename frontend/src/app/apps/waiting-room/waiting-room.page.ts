import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LucideRotateCw } from '@lucide/angular';
import { Subject, catchError, from, interval, map, of, switchMap } from 'rxjs';

import {
  Api,
  agendaDoctorsList,
  appointmentsArriveCreate,
  appointmentsCalendar,
  appointmentsCallCreate,
} from '../../core/api';
import { AgendaDoctor } from '../../core/api/models/agenda-doctor';
import { Appointment } from '../../core/api/models/appointment';
import { AuthService } from '../../core/auth/auth.service';
import { hasRole } from '../../core/auth/roles';
import { canManageBilling } from '../billing/billing.model';
import { ApiError, asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { NavbarStatus } from '../../shell/navbar/navbar-status.service';
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../../ui/buttons/button-classes';
import { clinicToday } from '../../ui/calendar-view/calendar-view.model';
import { formatTime } from '../../ui/format/format';
import { INPUT_CLASS } from '../../ui/forms/form-field';
import { KanbanCard, KanbanStatus, KanbanTag } from '../../ui/kanban-view/kanban-card';
import { KanbanCardTemplate, KanbanView } from '../../ui/kanban-view/kanban-view';
import { KanbanMove } from '../../ui/kanban-view/kanban-view.model';
import { RiskBadge } from '../../ui/risk-badge/risk-badge';
import {
  ForecastStatus,
  NoShowForecasts,
  canSeeForecast,
  isForecastable,
} from '../agenda/noshow-forecast';
import { allPages } from '../settings/settings-state';
import {
  CardAction,
  REFRESH_MS,
  WAITING_COLUMNS,
  boardAppointments,
  canDrop,
  cardBilling,
  cardChip,
  cardTags,
  columnOf,
  consultationUrl,
  longDay,
  patientName,
  patientUrl,
  waitingKpis,
} from './waiting-room.model';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The live chips count minutes: one tick per second keeps them exact without a reload. */
const CLOCK_MS = 1000;

type Load = readonly Appointment[] | ApiError;

/**
 * Waiting room of the day (EF-31, §9.3 kanban, mockup SalleAttente): Confirmé → Arrivé →
 * En consultation → Terminé, live waiting times, « Marquer arrivé », « Appeler » (a doctor
 * then opens the consultation), refreshed every 10 s with « Mis à jour il y a N s » in the
 * navbar (D-42). Médecin and Secrétaire (`waiting_room.manage`); a doctor sees their own
 * patients by default, the doctor is kept in the URL.
 */
@Component({
  selector: 'mc-waiting-room-page',
  imports: [
    ForecastStatus,
    KanbanCard,
    KanbanCardTemplate,
    KanbanView,
    LucideRotateCw,
    RiskBadge,
    RouterLink,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col' },
  template: `
    <section class="flex flex-wrap items-end gap-4 px-5 pt-5 pb-3.5">
      <div>
        <p class="text-13 text-text-muted" data-testid="waiting-subtitle">{{ subtitle() }}</p>
        <h1 class="mt-1 font-display text-24 font-extrabold tracking-tight text-text">
          {{ text.title }}
        </h1>
      </div>
      <div class="ms-auto flex flex-wrap items-end gap-2.5">
        <div>
          <label for="waiting-doctor" class="mb-1 block text-sm font-medium text-text">{{
            text.doctorFilter
          }}</label>
          <select
            id="waiting-doctor"
            data-testid="doctor-filter"
            [class]="inputClass + ' h-[46px] min-w-48'"
            [value]="doctor()"
            (change)="setDoctor($any($event.target).value)"
          >
            <option value="" [selected]="doctor() === ''">{{ text.allDoctors }}</option>
            @for (item of doctors(); track item.id) {
              <option [value]="item.id" [selected]="item.id === doctor()">
                {{ item.full_name }}
              </option>
            }
          </select>
        </div>
        <dl [attr.aria-label]="text.kpis" class="flex flex-wrap gap-2.5" data-testid="kpis">
          <div class="rounded-card border border-border bg-surface px-3.5 py-2">
            <dt class="text-12 text-text-muted">{{ text.averageWait }}</dt>
            <dd class="font-display text-lg font-extrabold text-text" data-testid="kpi-wait">
              {{ averageWait() }}
            </dd>
          </div>
          <div class="rounded-card border border-border bg-surface px-3.5 py-2">
            <dt class="text-12 text-text-muted">{{ text.seen }}</dt>
            <dd class="font-display text-lg font-extrabold text-text" data-testid="kpi-seen">
              {{ seen() }}
            </dd>
          </div>
          <div class="rounded-card border border-border bg-surface px-3.5 py-2">
            <dt class="text-12 text-text-muted">{{ text.delay }}</dt>
            <dd
              class="font-display text-lg font-extrabold"
              [class]="late() ? 'text-warning' : 'text-text'"
              data-testid="kpi-delay"
            >
              {{ delay() }}
            </dd>
          </div>
        </dl>
      </div>
    </section>
    @if (doctorsError()) {
      <div class="px-5 pb-3">
        <p
          role="alert"
          class="flex flex-wrap items-center gap-3 rounded-card border border-border bg-danger-tint px-3 py-2 text-sm font-medium text-danger"
        >
          {{ text.doctorsError }}
          <button
            type="button"
            data-testid="doctors-retry"
            [class]="secondaryClass + ' h-8 px-3'"
            (click)="loadDoctors()"
          >
            <svg lucideRotateCw [size]="14" aria-hidden="true"></svg>{{ retryLabel }}
          </button>
        </p>
      </div>
    }
    <div class="px-5 pb-2">
      <mc-forecast-status
        [state]="forecasts.state()"
        [message]="forecasts.message()"
        (retry)="forecasts.retry()"
      />
    </div>
    <div class="px-5 pb-6">
      <mc-kanban-view
        [caption]="text.caption"
        [columns]="columns"
        [cards]="cards()"
        [cardId]="cardId"
        [cardLabel]="cardLabel"
        [columnOf]="columnOf"
        [transition]="transition"
        [canDrop]="canDrop"
        [movedMessage]="movedMessage"
        [loading]="loading()"
        [error]="error()"
        [errorTitle]="text.loadError"
        [emptyTitle]="text.emptyTitle"
        [emptyBody]="text.emptyBody"
        [emptyActionLabel]="text.emptyAction"
        emptyActionLink="/apps/agenda"
        (moved)="onMoved($event)"
        (retry)="reload()"
      >
        <ng-template [mcKanbanCard]="cards()" let-card let-move="move" let-pending="pending">
          <mc-kanban-card
            [title]="cardLabel(card)"
            [subtitle]="cardSubtitle(card)"
            [link]="cardLink(card)"
            [tags]="tags(card)"
            [status]="chip(card)"
          >
            @if (forecasts.riskOf(card); as risk) {
              <mc-risk-badge
                class="mb-2.5"
                data-testid="card-risk"
                [forecast]="risk === 'pending' ? null : risk"
                [pending]="risk === 'pending'"
              />
            }
            @switch (columnOf(card)) {
              @case ('done') {
                @if (billingAction(card); as action) {
                  <a
                    data-testid="card-action"
                    [routerLink]="action.link"
                    [queryParams]="action.queryParams"
                    [class]="secondaryClass + ' h-[34px] w-full text-13'"
                    >{{ action.label }}</a
                  >
                }
              }
              @case ('confirmed') {
                <button
                  type="button"
                  data-testid="card-action"
                  [class]="secondaryClass + ' h-[34px] w-full text-13'"
                  [disabled]="pending"
                  (click)="move('arrived')"
                >
                  {{ text.markArrived }}
                </button>
              }
              @case ('arrived') {
                <button
                  type="button"
                  data-testid="card-action"
                  [class]="primaryClass + ' h-[34px] w-full text-13'"
                  [disabled]="pending"
                  (click)="move('in_consultation')"
                >
                  {{ text.call }}
                </button>
              }
              @case ('in_consultation') {
                @if (isDoctor()) {
                  <a
                    data-testid="card-action"
                    [routerLink]="consultationPath"
                    [queryParams]="{ 'rendez-vous': card.id }"
                    [class]="primaryClass + ' h-[34px] w-full text-13'"
                    >{{ text.openConsultation }}</a
                  >
                }
              }
            }
          </mc-kanban-card>
        </ng-template>
      </mc-kanban-view>
    </div>
  `,
})
export class WaitingRoomPage {
  private readonly api = inject(Api);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly navbarStatus = inject(NavbarStatus);

  protected readonly text = fr.pages.waitingRoom;
  protected readonly retryLabel = fr.pages.agenda.retry;
  protected readonly columns = WAITING_COLUMNS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly consultationPath = '/apps/consultations/nouvelle';
  protected readonly columnOf = columnOf;
  protected readonly canDrop = canDrop;
  protected readonly cardId = (appointment: Appointment): string => appointment.id;
  protected readonly cardLabel = patientName;

  protected readonly isDoctor = computed(() => hasRole(this.auth.user()?.roles, 'MEDECIN'));
  /** « Créer une facture » (billing.manage, §3.2): the « Terminé » card's action. */
  private readonly canInvoice = computed(() => canManageBilling(this.auth.user()?.roles));
  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  /** Selected doctor id, '' for « Tous les médecins »; a doctor starts on their own patients. */
  protected readonly doctor = computed(() => {
    const value = this.params().get('doctor');
    if (value === null) {
      return this.isDoctor() ? (this.auth.user()?.id ?? '') : '';
    }
    return UUID_PATTERN.test(value) ? value : '';
  });
  protected readonly doctors = signal<readonly AgendaDoctor[]>([]);
  protected readonly doctorsError = signal(false);

  private readonly appointments = signal<readonly Appointment[]>([]);
  /**
   * EF-74 (T-63): today's no-show forecast of the Planifié / Confirmé cards, for the Médecin
   * and the Secrétaire (D-65 (6)); asked for with the board, not on every 10 s refresh.
   * A badge only: nothing is cancelled nor blocked.
   */
  protected readonly forecasts = new NoShowForecasts(inject(Api));
  protected readonly cards = computed(() => boardAppointments(this.appointments()));
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  protected readonly now = signal(new Date());
  private readonly loads = new Subject<{ doctor: string; background: boolean }>();
  /** The board holds data from the server (a failed refresh then keeps it). */
  private loaded = false;

  protected readonly subtitle = computed(() => {
    const doctor = this.doctors().find((item) => item.id === this.doctor());
    return this.text.subtitle(longDay(this.now()), doctor?.full_name ?? null);
  });
  private readonly kpis = computed(() => waitingKpis(this.appointments(), this.now()));
  protected readonly averageWait = computed(() => {
    const wait = this.kpis().averageWait;
    return wait === null ? this.text.noValue : this.text.duration(wait);
  });
  protected readonly seen = computed(() =>
    this.text.seenValue(this.kpis().seen, this.kpis().expected),
  );
  /** Behind the agenda: the indicator takes the warning colour of the mockup. */
  protected readonly late = computed(() => (this.kpis().delay ?? 0) > 0);
  protected readonly delay = computed(() => {
    const delay = this.kpis().delay;
    return delay === null ? this.text.noValue : this.text.delayValue(delay);
  });

  /** EF-31: « Marquer arrivé » and « Appeler » are status transitions with the version (RG-26). */
  protected readonly transition = async (move: KanbanMove<Appointment>): Promise<unknown> => {
    const fn = move.to === 'arrived' ? appointmentsArriveCreate : appointmentsCallCreate;
    try {
      return await this.api.invoke(
        fn,
        { id: move.card.id, body: { version: move.card.version } },
        silentErrors(),
      );
    } catch (failure: unknown) {
      const error = asApiError(failure);
      if (error.status === 409) {
        // The board is out of date (stale version, status changed elsewhere): reload it.
        this.reload(true);
        if (error.code === 'stale_version') {
          throw new ApiError(409, error.code, this.text.staleReloaded);
        }
      }
      throw error;
    }
  };

  protected readonly movedMessage = (move: KanbanMove<Appointment>): string =>
    move.to === 'arrived'
      ? this.text.arrived(patientName(move.card))
      : this.text.called(patientName(move.card));

  constructor() {
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => this.navbarStatus.clear());
    void this.loadDoctors();

    this.loads
      .pipe(
        switchMap(({ doctor, background }) => {
          if (!background) {
            this.loading.set(true);
          }
          const today = clinicToday(new Date());
          return from(
            this.api.invoke(
              appointmentsCalendar,
              { start: today, end: today, ...(doctor ? { doctor } : {}) },
              silentErrors(),
            ),
          ).pipe(
            map((rows): Load => rows),
            catchError((failure: unknown) => of(asApiError(failure))),
            map((result) => ({ result, background })),
          );
        }),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe(({ result, background }) => {
        this.loading.set(false);
        if (result instanceof ApiError) {
          // A failed refresh keeps the board shown; the navbar says it is not fresh.
          if (background && this.loaded) {
            this.navbarStatus.failed();
          } else {
            this.error.set(true);
            this.navbarStatus.clear();
          }
          return;
        }
        this.loaded = true;
        this.error.set(false);
        this.appointments.set(result);
        this.navbarStatus.updated();
        // The 10 s refresh asks again only when a new Planifié / Confirmé card has no forecast.
        if (!background || this.missingForecast()) this.loadForecasts();
      });

    effect(() => {
      this.loaded = false;
      this.loads.next({ doctor: this.doctor(), background: false });
    });

    interval(REFRESH_MS)
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe(() => {
        if (!this.error()) {
          this.reload(true);
        }
      });
    interval(CLOCK_MS)
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe(() => this.now.set(new Date()));
  }

  /** « Réessayer », a refused move, or the 10 s refresh (`background`: no skeleton). */
  reload(background = false): void {
    this.loads.next({ doctor: this.doctor(), background });
  }

  private missingForecast(): boolean {
    if (this.forecasts.state() !== 'ready') return false;
    const known = this.forecasts.byAppointment();
    return this.appointments().some((row) => isForecastable(row) && !known.has(row.id));
  }

  private loadForecasts(): void {
    if (!canSeeForecast(this.auth.user()?.roles) || !this.appointments().some(isForecastable)) {
      this.forecasts.clear();
      return;
    }
    const today = clinicToday(new Date());
    const doctor = this.doctor();
    void this.forecasts.load({ start: today, end: today, ...(doctor ? { doctor } : {}) });
  }

  protected setDoctor(doctor: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { doctor: doctor || 'all' },
      queryParamsHandling: 'merge',
    });
  }

  /** EF-31: after « Appeler », the doctor goes to the consultation; otherwise the board refreshes. */
  protected onMoved(move: KanbanMove<Appointment>): void {
    if (move.to === 'in_consultation' && this.isDoctor()) {
      void this.router.navigateByUrl(consultationUrl(move.card));
      return;
    }
    this.reload(true);
  }

  protected cardSubtitle(appointment: Appointment): string {
    const parts = [formatTime(appointment.start), appointment.type_label];
    if (!this.doctor()) {
      parts.push(appointment.doctor_name);
    }
    return parts.join(' · ');
  }

  protected cardLink(appointment: Appointment): string {
    return patientUrl(appointment);
  }

  protected tags(appointment: Appointment): KanbanTag[] {
    return cardTags(appointment);
  }

  protected chip(appointment: Appointment): KanbanStatus | null {
    return (
      cardChip(appointment, this.now()) ?? cardBilling(appointment, this.canInvoice())?.chip ?? null
    );
  }

  protected billingAction(appointment: Appointment): CardAction | null {
    return cardBilling(appointment, this.canInvoice())?.action ?? null;
  }

  async loadDoctors(): Promise<void> {
    try {
      this.doctors.set(
        await allPages((page) => this.api.invoke(agendaDoctorsList, { page }, silentErrors())),
      );
      this.doctorsError.set(false);
    } catch {
      this.doctorsError.set(true);
    }
  }
}
