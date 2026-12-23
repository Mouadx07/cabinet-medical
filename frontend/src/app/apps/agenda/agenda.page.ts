import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, catchError, forkJoin, from, map, of, switchMap, tap } from 'rxjs';

import {
  Api,
  agendaAvailability,
  agendaDoctorsList,
  appointmentTypesList,
  appointmentsCalendar,
  appointmentsPartialUpdate,
} from '../../core/api';
import { AgendaAppointmentType } from '../../core/api/models/agenda-appointment-type';
import { AgendaDoctor } from '../../core/api/models/agenda-doctor';
import { Appointment } from '../../core/api/models/appointment';
import { AvailabilityDay } from '../../core/api/models/availability-day';
import { SlotSuggestion } from '../../core/api/models/slot-suggestion';
import { AuthService } from '../../core/auth/auth.service';
import { ApiError, asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../../ui/buttons/button-classes';
import { CalendarMove, CalendarRange, CalendarView } from '../../ui/calendar-view/calendar-view';
import {
  clinicToday,
  closedRanges,
  periodRange,
  toClinicWall,
  visibleHours,
  wallTime,
} from '../../ui/calendar-view/calendar-view.model';
import { ControlPanel, Crumb } from '../../ui/control-panel/control-panel';
import { ControlPanelState, ViewMode } from '../../ui/control-panel/control-panel.state';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import { FilterChips } from '../../ui/filter-chips/filter-chips';
import { HasUnsavedChanges } from '../../ui/form-view/unsaved-changes.guard';
import { INPUT_CLASS } from '../../ui/forms/form-field';
import {
  AgendaViewState,
  RISK_CHIPS,
  RiskFilter,
  STATUS_FILTERS,
  STATUS_LEGEND,
  agendaQueryParams,
  agendaRights,
  conflictSuggestions,
  isSlotConflict,
  mergeAvailability,
  movedMessage,
  parseAgendaState,
  patientLabel,
  suggestionLabel,
  toCalendarItem,
  visibleAppointments,
} from './agenda.model';
import { AppointmentDetailDialog } from './appointment-detail';
import { ForecastStatus, NoShowForecasts, canSeeForecast, isForecastable } from './noshow-forecast';
import { AppointmentDraft, AppointmentForm } from './appointment-form';

const VIEWS: readonly ViewMode[] = ['calendar'];

interface CalendarData {
  readonly appointments: readonly Appointment[];
  readonly days: readonly AvailabilityDay[];
}

interface AgendaLoad {
  readonly range: CalendarRange;
  readonly doctor: string;
  /** EF-74, D-68: empty = every appointment. */
  readonly risk: RiskFilter;
  /** « Tous les médecins »: the doctors whose hours are merged (EF-25). */
  readonly everyDoctor: readonly string[];
}

interface Conflict {
  readonly appointment: Appointment;
  readonly minutes: number;
  readonly previousStart: string;
  readonly previousMinutes: number;
  readonly message: string;
  readonly suggestions: readonly SlotSuggestion[];
}

async function allPages<T>(
  load: (page: number) => Promise<{ results: T[]; next?: string | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; page <= 20; page++) {
    const body = await load(page);
    rows.push(...body.results);
    if (!body.next) break;
  }
  return rows;
}

/**
 * Agenda (T-27; EF-25 → EF-30): day, week and month calendar of the appointments, filtered
 * by doctor and status, coloured by status, closed times greyed. Médecin and Secrétaire
 * book with « Nouveau rendez-vous » (or the empty state's action), move and
 * resize by drag with « Annuler l’action » for 5 s, and open an appointment for its
 * history, a new time or its cancellation. The Responsable reads only (§3.2, D-10).
 * View, day, doctor and risk level (EF-74) are kept in the URL; a refused slot (409)
 * proposes the 3 next free slots (EF-27).
 */
@Component({
  selector: 'mc-agenda-page',
  imports: [
    AppointmentDetailDialog,
    AppointmentForm,
    CalendarView,
    ControlPanel,
    FilterChips,
    ForecastStatus,
    ModalDialog,
    NgTemplateOutlet,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col' },
  template: `
    <mc-control-panel
      [breadcrumb]="breadcrumb"
      [subtitle]="subtitle()"
      [newLabel]="rights().manage ? text.newAppointment : null"
      [searchLabel]="text.searchLabel"
      [searchPlaceholder]="text.searchPlaceholder"
      [filters]="filters"
      [views]="views"
      [favoritesKey]="'agenda'"
      (create)="openNew()"
      (stateChange)="panel.set($event)"
    />
    <div class="flex flex-col gap-3 px-5 pb-6">
      @if (optionsError()) {
        <div
          class="flex flex-wrap items-center gap-3 rounded-card bg-danger-tint px-4 py-2.5"
          data-testid="options-error"
        >
          <p role="alert" class="text-sm font-medium text-danger">
            {{ doctorsError() ? text.doctorsError : formText.optionsError }}
          </p>
          <ng-container [ngTemplateOutlet]="optionsRetry" />
        </div>
      }
      <mc-calendar-view
        [items]="items()"
        [closed]="closed()"
        [hours]="hours()"
        [mode]="view().mode"
        [date]="view().date"
        [loading]="loading()"
        [error]="loadError() !== null"
        [errorTitle]="text.loadError"
        [errorBody]="loadError()"
        [emptyTitle]="risk() ? text.riskFilter.empty : text.emptyTitle"
        [emptyActionLabel]="rights().manage ? text.emptyAction : null"
        [legend]="legend"
        [dayCount]="text.dayCount"
        [dayEmpty]="risk() ? text.riskFilter.dayEmpty : text.dayEmpty"
        (rangeChange)="onRange($event)"
        (itemOpen)="detailId.set($event)"
        (itemMove)="onMove($event)"
        (create)="openNew()"
        (retry)="reload()"
      >
        <div calendarFilters class="flex items-center gap-2">
          <label for="agenda-doctor" class="text-13 font-medium text-text-muted">{{
            text.doctorFilter
          }}</label>
          <select
            id="agenda-doctor"
            data-testid="doctor-filter"
            [class]="inputClass + ' w-56'"
            [value]="view().doctor"
            (change)="setDoctor($any($event.target).value)"
          >
            <option value="">{{ text.allDoctors }}</option>
            @for (doctor of doctors(); track doctor.id) {
              <option [value]="doctor.id" [selected]="doctor.id === view().doctor">
                {{ doctor.full_name }}
              </option>
            }
          </select>
        </div>
        @if (forecastAllowed()) {
          <mc-filter-chips
            calendarFilters
            data-testid="risk-filter"
            [label]="text.riskFilter.label"
            [chips]="riskChips"
            [value]="risk()"
            [disabled]="forecasts.noModel()"
            (valueChange)="setRisk($event)"
          />
        }
        <div calendarFooter class="flex flex-col items-end gap-1 text-right">
          <p class="text-12 text-text-muted" data-testid="agenda-hint">
            @if (!rights().manage) {
              {{ text.readOnly }}
            }
            @if (cancelledHidden()) {
              {{ text.cancelledHidden }}
            }
          </p>
          <mc-forecast-status
            [state]="forecasts.state()"
            [message]="forecasts.message()"
            (retry)="forecasts.retry()"
          />
        </div>
      </mc-calendar-view>
    </div>

    <!--
      §9.4: the doctors and types lists can be asked for again without reloading the page.
      aria-disabled, not disabled, while pending: a disabled button would drop the focus (2.4.3).
    -->
    <ng-template #optionsRetry>
      <button
        type="button"
        #retryButton
        data-testid="options-retry"
        [class]="secondaryClass + ' aria-disabled:cursor-not-allowed aria-disabled:opacity-60'"
        [attr.aria-disabled]="optionsPending() || null"
        (click)="retryOptions(retryButton)"
      >
        {{ text.retry }}
      </button>
    </ng-template>

    @if (createWindow() && draft(); as start) {
      <mc-modal-dialog [open]="true" [heading]="formText.heading" [wide]="true">
        @if (optionsError()) {
          <div body class="flex flex-wrap items-center gap-2">
            <p role="alert" class="text-danger">{{ formText.optionsError }}</p>
            <ng-container [ngTemplateOutlet]="optionsRetry" />
          </div>
        }
        <mc-appointment-form
          [draft]="start"
          [doctors]="doctors()"
          [types]="types()"
          [rights]="rights()"
          (saved)="onSaved()"
          (closed)="dropCreate()"
        />
      </mc-modal-dialog>
    }

    @if (detailId(); as id) {
      <mc-appointment-detail
        [appointmentId]="id"
        [rights]="rights()"
        (changed)="reload()"
        (closed)="detailId.set(null)"
      />
    }

    <mc-modal-dialog
      [open]="conflict() !== null"
      [heading]="text.conflict.heading"
      dialogRole="alertdialog"
      [dismissible]="true"
      (dismissed)="conflict.set(null)"
    >
      <p body data-testid="conflict-message">{{ conflict()?.message }}</p>
      @if (conflict(); as refused) {
        @if (refused.suggestions.length > 0) {
          <p class="text-sm font-medium text-text">{{ text.conflict.suggestionsTitle }}</p>
          <ul class="mt-2 flex flex-col gap-2" data-testid="suggestions">
            @for (slot of refused.suggestions; track slot.start) {
              <li>
                <button
                  type="button"
                  data-testid="suggestion"
                  [class]="secondaryClass + ' w-full justify-start'"
                  [disabled]="moving()"
                  (click)="moveTo(refused, slot)"
                >
                  {{ text.conflict.moveTo(label(slot)) }}
                </button>
              </li>
            }
          </ul>
        } @else {
          <p class="text-sm text-text-muted">{{ text.conflict.noSuggestion }}</p>
        }
        <div class="mt-4 flex justify-end">
          <button
            type="button"
            data-testid="conflict-close"
            [class]="primaryClass"
            (click)="conflict.set(null)"
          >
            {{ text.conflict.close }}
          </button>
        </div>
      }
    </mc-modal-dialog>
  `,
})
export class AgendaPage implements HasUnsavedChanges {
  protected readonly text = fr.pages.agenda;
  protected readonly formText = fr.pages.agenda.form;
  protected readonly views = VIEWS;
  protected readonly filters = STATUS_FILTERS;
  protected readonly legend = STATUS_LEGEND;
  protected readonly riskChips = RISK_CHIPS;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly breadcrumb: readonly Crumb[] = [{ label: fr.apps.agenda }];

  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly notifications = inject(NotificationService);
  private readonly user = inject(AuthService).user;
  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });

  protected readonly rights = computed(() => agendaRights(this.user()));
  protected readonly view = computed<AgendaViewState>(() =>
    parseAgendaState(this.params(), this.rights().ownDoctorId ?? ''),
  );
  /** Its own signal, so a change of view or day alone does not reload twice. */
  private readonly doctor = computed(() => this.view().doctor);
  protected readonly forecastAllowed = computed(() => canSeeForecast(this.user()?.roles));
  /** EF-74, D-68: ignored in a shared URL when the role has no forecast (the API refuses it). */
  protected readonly risk = computed<RiskFilter>(() =>
    this.forecastAllowed() ? this.view().risk : '',
  );
  protected readonly panel = signal<ControlPanelState | null>(null);
  protected readonly doctors = signal<readonly AgendaDoctor[]>([]);
  protected readonly doctorsError = signal(false);
  protected readonly types = signal<readonly AgendaAppointmentType[]>([]);
  protected readonly optionsError = signal(false);
  protected readonly optionsPending = signal(false);
  protected readonly appointments = signal<readonly Appointment[]>([]);
  protected readonly days = signal<readonly AvailabilityDay[]>([]);
  protected readonly loading = signal(true);
  /** `null` = no error; otherwise the sentence under the title (API message or default). */
  protected readonly loadError = signal<string | null>(null);
  protected readonly detailId = signal<string | null>(null);
  protected readonly draft = signal<AppointmentDraft | null>(null);
  protected readonly createWindow = signal(false);
  protected readonly conflict = signal<Conflict | null>(null);
  protected readonly moving = signal(false);

  protected readonly visible = computed(() => {
    const state = this.panel();
    return visibleAppointments(this.appointments(), state?.filters ?? [], state?.search ?? []);
  });
  /**
   * EF-74 (T-63): the no-show forecast of the period's Planifié / Confirmé appointments, for
   * the Médecin and the Secrétaire only (D-65 (6)). A badge; it never cancels nor blocks.
   */
  protected readonly forecasts = new NoShowForecasts(inject(Api));
  protected readonly items = computed(() => {
    const showDoctor = !this.view().doctor;
    return this.visible().map((appointment) =>
      toCalendarItem(appointment, this.rights(), showDoctor, this.forecasts.riskOf(appointment)),
    );
  });
  protected readonly closed = computed(() => closedRanges(this.days()));
  /** Day and week grids: the opening hours of the period, widened to its appointments. */
  protected readonly hours = computed(() => visibleHours(this.days(), this.visible()));
  protected readonly subtitle = computed(() =>
    this.loading() || this.loadError() !== null
      ? null
      : this.text.periodCount(this.visible().length),
  );
  protected readonly cancelledHidden = computed(() => (this.panel()?.filters ?? []).length === 0);

  private readonly form = viewChild(AppointmentForm);
  private readonly range = signal<CalendarRange | null>(null);
  private readonly loads = new Subject<AgendaLoad>();
  /** Set once the doctors list was asked for (even refused): « Tous les médecins » needs it. */
  private readonly doctorsLoaded = signal(false);
  private readonly allDoctorIds = computed(() =>
    this.doctorsLoaded() ? this.doctors().map((doctor) => doctor.id) : null,
  );
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  constructor() {
    const destroyRef = inject(DestroyRef);
    void this.loadOptions();
    // The URL's period is asked for at once, not after the calendar's first drawing: its
    // `rangeChange` then finds the same range and loads nothing more (T-58, ENF-14).
    const opening = untracked(this.view);
    const day = opening.date || clinicToday();
    this.range.set({ mode: opening.mode, date: day, ...periodRange(opening.mode, day) });

    this.loads
      .pipe(
        tap(() => {
          this.loading.set(true);
          this.loadError.set(null);
        }),
        switchMap(({ range, doctor, risk, everyDoctor }) =>
          forkJoin({
            appointments: from(
              this.api.invoke(
                appointmentsCalendar,
                {
                  start: range.start,
                  end: range.end,
                  ...(doctor ? { doctor } : {}),
                  ...(risk ? { risk } : {}),
                },
                silentErrors(),
              ),
            ),
            // EF-25: one doctor's hours, or « Tous les médecins »: greyed where none works.
            days: doctor
              ? this.availability(doctor, range)
              : everyDoctor.length > 0
                ? forkJoin(everyDoctor.map((id) => this.availability(id, range))).pipe(
                    map(mergeAvailability),
                  )
                : of([] as AvailabilityDay[]),
          }).pipe(
            map((data): CalendarData | ApiError => data),
            catchError((failure: unknown) => of(asApiError(failure))),
          ),
        ),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe((result) => {
        this.loading.set(false);
        if (result instanceof ApiError) {
          // D-68: the risk filter was refused, no model is published: only « Tous » stays active.
          if (result.code === 'forecast_unavailable') this.forecasts.noModel.set(true);
          // D-48: a range refused by the API keeps its own sentence (« … dépasse 42 jours »).
          this.loadError.set(result.status === 400 ? result.message : fr.calendarView.errorBody);
          return;
        }
        this.appointments.set(result.appointments);
        this.days.set(result.days);
        this.loadForecasts();
      });

    effect(() => {
      const range = this.range();
      const doctor = this.doctor();
      const risk = this.risk();
      const everyDoctor = doctor ? [] : this.allDoctorIds();
      if (range && everyDoctor) this.loads.next({ range, doctor, risk, everyDoctor });
    });
  }

  /** EF-74: the period's forecasts, asked for only when an appointment can show one. */
  private loadForecasts(): void {
    const range = this.range();
    const doctor = this.view().doctor;
    if (!range || !this.forecastAllowed() || !this.appointments().some(isForecastable)) {
      this.forecasts.clear();
      return;
    }
    void this.forecasts.load({
      start: range.start,
      end: range.end,
      ...(doctor ? { doctor } : {}),
    });
  }

  /** For `unsavedChangesGuard`: a typed booking form asks before the page is left. */
  canLeave(): boolean | Promise<boolean> {
    return this.form()?.canLeave() ?? true;
  }

  /** « Réessayer », or after a change made in the detail. */
  reload(): void {
    const range = this.range();
    const doctor = this.view().doctor;
    if (range)
      this.loads.next({
        range,
        doctor,
        risk: this.risk(),
        everyDoctor: doctor ? [] : (this.allDoctorIds() ?? []),
      });
  }

  protected onRange(range: CalendarRange): void {
    // A day picked inside the same period only moves the URL day: no reload.
    const loaded = this.range();
    if (
      !loaded ||
      loaded.mode !== range.mode ||
      loaded.start !== range.start ||
      loaded.end !== range.end
    ) {
      this.range.set(range);
    }
    const current = this.view();
    if (current.mode !== range.mode || current.date !== range.date) {
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: agendaQueryParams({ ...current, mode: range.mode, date: range.date }),
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  }

  protected setDoctor(doctor: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: agendaQueryParams({ ...this.view(), doctor }),
      queryParamsHandling: 'merge',
    });
  }

  /** « Risque : … »: an aid for reminders, never a reason to refuse an appointment (D-68). */
  protected setRisk(risk: RiskFilter): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: agendaQueryParams({ ...this.view(), risk }),
      queryParamsHandling: 'merge',
    });
  }

  protected label(slot: SlotSuggestion): string {
    return suggestionLabel(slot);
  }

  /** « Nouveau rendez-vous » and the empty state: the form in a window (keyboard path). */
  protected openNew(): void {
    if (!this.rights().manage || this.draft()) return;
    const today = clinicToday();
    const date = this.view().date || today;
    const now = toClinicWall(new Date(Date.now() + 15 * 60_000));
    now.setUTCMinutes(Math.ceil(now.getUTCMinutes() / 5) * 5, 0, 0);
    this.draft.set({
      date,
      time: date === today ? wallTime(now) : '09:00',
      minutes: null,
      doctor: this.view().doctor || this.rights().ownDoctorId || '',
    });
    this.createWindow.set(true);
  }

  protected dropCreate(): void {
    this.createWindow.set(false);
    this.draft.set(null);
  }

  protected onSaved(): void {
    this.dropCreate();
    this.reload();
  }

  /** EF-28: drag or resize, same checks as booking; « Annuler l’action » for 5 s. */
  protected async onMove(move: CalendarMove): Promise<void> {
    const appointment = this.appointments().find((row) => row.id === move.id);
    if (!appointment) {
      move.revert();
      return;
    }
    try {
      const updated = await this.patch(appointment, move.start, move.minutes);
      this.announce(updated, move.kind, move.previousStart, move.previousMinutes);
    } catch (failure) {
      move.revert();
      const error = asApiError(failure);
      if (isSlotConflict(error)) {
        this.conflict.set({
          appointment,
          minutes: move.minutes,
          previousStart: move.previousStart,
          previousMinutes: move.previousMinutes,
          message: error.message,
          suggestions: conflictSuggestions(error),
        });
      } else {
        this.refused(error);
      }
    }
  }

  /** EF-27: move to one of the proposed free slots. */
  protected async moveTo(refused: Conflict, slot: SlotSuggestion): Promise<void> {
    if (this.moving()) return;
    this.moving.set(true);
    try {
      const updated = await this.patch(refused.appointment, slot.start, refused.minutes);
      this.conflict.set(null);
      this.announce(updated, 'move', refused.previousStart, refused.previousMinutes);
    } catch (failure) {
      const error = asApiError(failure);
      if (isSlotConflict(error)) {
        this.conflict.set({
          ...refused,
          message: error.message,
          suggestions: conflictSuggestions(error),
        });
      } else {
        this.conflict.set(null);
        this.refused(error);
      }
    } finally {
      this.moving.set(false);
    }
  }

  private async patch(
    appointment: Appointment,
    start: string,
    minutes: number,
  ): Promise<Appointment> {
    const updated = await this.api.invoke(
      appointmentsPartialUpdate,
      { id: appointment.id, body: { start, duration: minutes, version: appointment.version } },
      silentErrors(),
    );
    this.appointments.update((rows) => rows.map((row) => (row.id === updated.id ? updated : row)));
    return updated;
  }

  private announce(
    updated: Appointment,
    kind: 'move' | 'resize',
    previousStart: string,
    previousMinutes: number,
  ): void {
    const name = patientLabel(updated);
    const message =
      kind === 'move'
        ? movedMessage(name, updated.start)
        : this.text.resized(name, updated.duration);
    this.notifications.undoable(
      message,
      () => void this.undo(updated.id, previousStart, previousMinutes),
    );
  }

  /** « Annuler l’action »: back to the previous time, with the current version. */
  private async undo(id: string, previousStart: string, previousMinutes: number): Promise<void> {
    const current = this.appointments().find((row) => row.id === id);
    if (!current) return;
    const name = patientLabel(current);
    try {
      await this.patch(current, previousStart, previousMinutes);
      this.notifications.success(this.text.undone(name));
    } catch (failure) {
      this.notifications.error(this.text.undoFailed(name, asApiError(failure).message));
      this.reload();
    }
  }

  /** Any other refusal: its message; a stale version (RG-26) or a new status reloads. */
  private refused(error: ApiError): void {
    if (error.status === 409) {
      // RG-26 / D-23: keep « Modifié par X à HH:MM » from the API.
      this.notifications.error(
        error.code === 'stale_version' ? this.text.staleReloaded(error.message) : error.message,
      );
      this.reload();
    } else {
      this.notifications.error(error.message);
    }
  }

  private availability(doctor: string, range: CalendarRange) {
    return from(
      this.api.invoke(
        agendaAvailability,
        { doctor, start: range.start, end: range.end },
        silentErrors(),
      ),
    ).pipe(map((availability) => availability.days));
  }

  /**
   * « Réessayer » after the doctors or types failed to load (§9.4). New doctors re-run the
   * calendar effect, so « Tous les médecins » greys again what no doctor works.
   */
  protected async retryOptions(button: HTMLElement): Promise<void> {
    if (this.optionsPending()) return;
    const dialog = button.closest<HTMLElement>('[role="dialog"]');
    this.optionsPending.set(true);
    try {
      await this.loadOptions();
    } finally {
      this.optionsPending.set(false);
    }
    // Failed again: the alert and its focused button stay. Otherwise the button left with its
    // alert: focus goes on, not back to the page (WCAG 2.4.3).
    if (this.optionsError()) return;
    afterNextRender(
      () => {
        if (document.activeElement && document.activeElement !== document.body) return;
        const target = dialog?.isConnected
          ? dialog.querySelector<HTMLElement>('input, select, textarea, button:not([disabled])')
          : this.host.nativeElement.querySelector<HTMLElement>('[data-testid="doctor-filter"]');
        target?.focus();
      },
      { injector: this.injector },
    );
  }

  /** The alert stays (with its « Réessayer ») until a load succeeds. */
  private async loadOptions(): Promise<void> {
    let failed = false;
    try {
      this.doctors.set(
        await allPages((page) => this.api.invoke(agendaDoctorsList, { page }, silentErrors())),
      );
      this.doctorsError.set(false);
    } catch {
      this.doctorsError.set(true);
      failed = true;
    } finally {
      this.doctorsLoaded.set(true);
    }
    if (this.rights().manage) {
      try {
        this.types.set(
          await allPages((page) => this.api.invoke(appointmentTypesList, { page }, silentErrors())),
        );
      } catch {
        failed = true;
      }
    }
    this.optionsError.set(failed);
  }
}
