import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';

import {
  Api,
  appointmentsCancelCreate,
  appointmentsConfirmCreate,
  appointmentsPartialUpdate,
  appointmentsRetrieve,
} from '../../core/api';
import { AppointmentDetail as Detail } from '../../core/api/models/appointment-detail';
import { SlotSuggestion } from '../../core/api/models/slot-suggestion';
import { applyServerErrors } from '../../core/forms/apply-server-errors';
import { ApiError, asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import {
  DANGER_BUTTON_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../ui/buttons/button-classes';
import {
  fromClinicWall,
  toClinicWall,
  wallAt,
  wallDate,
  wallTime,
} from '../../ui/calendar-view/calendar-view.model';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import { formatDate, formatDateTime, formatTime } from '../../ui/format/format';
import {
  FormField,
  INPUT_CLASS,
  controlError,
  describedBy,
  focusFirstInvalid,
} from '../../ui/forms/form-field';
import { SKELETON_DELAY_MS } from '../../ui/states/loading';
import { StatusBadge } from '../../ui/status-badge/status-badge';
import {
  AgendaRights,
  STATUS_BADGE_TONES,
  canCancel,
  canConfirm,
  canManageDoctor,
  conflictSuggestions,
  durationOf,
  isLocked,
  isSlotConflict,
  movedMessage,
  patientLabel,
  statusLabel,
  suggestionLabel,
} from './agenda.model';
import { durationValidator, timeValidator } from './appointment-form';

type Mode = 'view' | 'reschedule' | 'cancel';

let nextId = 0;

/**
 * Detail of an appointment (EF-30): patient (name and file number only, D-10), doctor,
 * type, times, motif, status and the history of its statuses with author and time. Actions
 * for whoever manages this agenda (D-08), never on a closed appointment (RG-13): confirm,
 * change the time (keyboard alternative to drag, EF-28, same 409 handling) and cancel with
 * a required reason in a window naming the appointment (EF-29).
 */
@Component({
  selector: 'mc-appointment-detail',
  imports: [FormField, ModalDialog, ReactiveFormsModule, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-modal-dialog
      [open]="true"
      [heading]="heading()"
      [wide]="true"
      [dismissible]="mode() === 'view' && !pending()"
      (dismissed)="closed.emit()"
    >
      <div body data-testid="appointment-detail" [attr.aria-busy]="loading()">
        @if (loading()) {
          <p class="sr-only">{{ text.loading }}</p>
          @if (showSkeleton()) {
            <div class="flex flex-col gap-2" data-testid="detail-skeleton" aria-hidden="true">
              @for (line of [0, 1, 2, 3]; track line) {
                <span class="block h-5 animate-pulse rounded-chip bg-surface-muted"></span>
              }
            </div>
          }
        } @else if (loadError()) {
          <div role="alert" data-testid="detail-error" class="py-4 text-center">
            <p class="font-semibold text-text">{{ text.loadError }}</p>
            <button
              type="button"
              data-testid="detail-retry"
              [class]="secondaryClass + ' mt-3'"
              (click)="load()"
            >
              {{ text.retry }}
            </button>
          </div>
        } @else if (appointment(); as appt) {
          @if (mode() === 'cancel') {
            <p data-testid="cancel-body">{{ text.cancelBody }}</p>
          } @else {
            <dl class="grid grid-cols-1 gap-x-6 gap-y-3 text-sm text-text sm:grid-cols-2">
              <div>
                <dt class="text-text-muted">{{ text.patient }}</dt>
                <dd class="font-semibold" data-testid="detail-patient">
                  {{ name() }}
                  <span class="font-normal text-text-muted"
                    >· {{ text.fileNumber(appt.patient.file_number) }}</span
                  >
                </dd>
              </div>
              <div>
                <dt class="text-text-muted">{{ text.status }}</dt>
                <dd>
                  <mc-status-badge
                    [label]="statusText(appt.status)"
                    [tone]="badgeTones[appt.status]"
                  />
                </dd>
              </div>
              <div>
                <dt class="text-text-muted">{{ text.when }}</dt>
                <dd data-testid="detail-when">{{ when() }}</dd>
              </div>
              <div>
                <dt class="text-text-muted">{{ text.doctor }}</dt>
                <dd>{{ appt.doctor_name }}</dd>
              </div>
              <div>
                <dt class="text-text-muted">{{ text.type }}</dt>
                <dd>{{ appt.type_label }}</dd>
              </div>
              @if (appt.reason) {
                <div>
                  <dt class="text-text-muted">{{ text.reason }}</dt>
                  <dd data-testid="detail-reason">{{ appt.reason }}</dd>
                </div>
              }
              @if (appt.cancel_reason) {
                <div class="sm:col-span-2">
                  <dt class="text-text-muted">{{ text.cancelReason }}</dt>
                  <dd data-testid="detail-cancel-reason">{{ appt.cancel_reason }}</dd>
                </div>
              }
            </dl>
          }
        }
      </div>

      @if (!loading() && !loadError() && appointment(); as appt) {
        @switch (mode()) {
          @case ('view') {
            <section class="mt-2" [attr.aria-labelledby]="historyId">
              <h3 [id]="historyId" class="text-sm font-semibold text-text">{{ text.history }}</h3>
              @if (history().length === 0) {
                <p class="mt-1 text-sm text-text-muted">{{ text.historyEmpty }}</p>
              } @else {
                <ol
                  class="mt-2 flex flex-col gap-2 border-s border-border ps-4"
                  data-testid="status-history"
                >
                  @for (line of history(); track $index) {
                    <li class="relative text-sm" data-testid="history-line">
                      <span
                        class="absolute -start-[21px] top-1.5 size-2 rounded-full bg-primary"
                        aria-hidden="true"
                      ></span>
                      <span class="font-medium text-text">{{
                        historyLine(line.from_status, line.to_status)
                      }}</span>
                      <span class="text-text-muted">
                        {{
                          text.historyBy(
                            line.changed_by_name ?? text.historySystem,
                            dateTime(line.changed_at)
                          )
                        }}</span
                      >
                    </li>
                  }
                </ol>
              }
            </section>
            @if (locked()) {
              <p
                class="mt-4 rounded-control bg-surface-muted px-3 py-2 text-sm text-text-muted"
                data-testid="detail-locked"
              >
                {{ text.locked }}
              </p>
            }
            @if (banner(); as message) {
              <p
                role="alert"
                class="mt-4 rounded-control bg-danger-tint px-3 py-2 text-sm text-text"
              >
                {{ message }}
              </p>
            }
            <div class="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                data-testid="detail-close"
                [class]="secondaryClass"
                (click)="closed.emit()"
              >
                {{ text.close }}
              </button>
              @if (manageable()) {
                @if (cancellable()) {
                  <button
                    type="button"
                    data-testid="detail-cancel"
                    [class]="dangerClass"
                    (click)="openCancel()"
                  >
                    {{ text.cancel }}
                  </button>
                }
                <button
                  type="button"
                  data-testid="detail-reschedule"
                  [class]="secondaryClass"
                  (click)="openReschedule()"
                >
                  {{ text.reschedule }}
                </button>
                @if (confirmable()) {
                  <button
                    type="button"
                    data-testid="detail-confirm"
                    [class]="primaryClass"
                    [disabled]="pending()"
                    (click)="confirm()"
                  >
                    @if (pending()) {
                      <span [class]="spinnerClass" aria-hidden="true"></span>
                    }
                    {{ text.confirm }}
                  </button>
                }
              }
            </div>
          }
          @case ('reschedule') {
            <form
              [formGroup]="slotForm"
              novalidate
              class="mt-4"
              data-testid="reschedule-form"
              (ngSubmit)="reschedule()"
            >
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <mc-form-field
                  [fieldId]="id + '-date'"
                  [label]="formText.date"
                  [error]="err('date')"
                >
                  <input
                    [id]="id + '-date'"
                    type="date"
                    formControlName="date"
                    [class]="inputClass"
                    [attr.aria-invalid]="invalid('date')"
                    [attr.aria-describedby]="describe('date', id + '-date')"
                  />
                </mc-form-field>
                <mc-form-field
                  [fieldId]="id + '-time'"
                  [label]="formText.time"
                  [error]="err('time')"
                >
                  <input
                    [id]="id + '-time'"
                    type="time"
                    step="300"
                    formControlName="time"
                    [class]="inputClass"
                    [attr.aria-invalid]="invalid('time')"
                    [attr.aria-describedby]="describe('time', id + '-time')"
                  />
                </mc-form-field>
                <mc-form-field
                  [fieldId]="id + '-duration'"
                  [label]="formText.duration"
                  [error]="err('duration')"
                >
                  <input
                    [id]="id + '-duration'"
                    type="number"
                    min="5"
                    max="120"
                    step="5"
                    formControlName="duration"
                    [class]="inputClass"
                    [attr.aria-invalid]="invalid('duration')"
                    [attr.aria-describedby]="describe('duration', id + '-duration')"
                  />
                </mc-form-field>
              </div>
              @if (banner(); as message) {
                <div
                  role="alert"
                  data-testid="detail-banner"
                  class="mt-3 rounded-control bg-danger-tint px-3 py-2 text-sm text-text"
                >
                  <p>{{ message }}</p>
                  @if (suggestions(); as slots) {
                    @if (slots.length > 0) {
                      <p class="mt-2 font-medium">{{ agendaText.conflict.suggestionsTitle }}</p>
                      <ul class="mt-1 flex flex-wrap gap-2" data-testid="suggestions">
                        @for (slot of slots; track slot.start) {
                          <li>
                            <button
                              type="button"
                              data-testid="suggestion"
                              [class]="secondaryClass"
                              [attr.aria-label]="agendaText.conflict.pick(label(slot))"
                              (click)="pick(slot)"
                            >
                              {{ label(slot) }}
                            </button>
                          </li>
                        }
                      </ul>
                    } @else {
                      <p class="mt-2">{{ agendaText.conflict.noSuggestion }}</p>
                    }
                  }
                </div>
              }
              <div class="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  data-testid="detail-back"
                  [class]="secondaryClass"
                  (click)="back()"
                >
                  {{ text.back }}
                </button>
                <button
                  type="submit"
                  data-testid="reschedule-submit"
                  [class]="primaryClass"
                  [disabled]="pending()"
                >
                  @if (pending()) {
                    <span [class]="spinnerClass" aria-hidden="true"></span>
                  }
                  {{ text.rescheduleSubmit }}
                </button>
              </div>
            </form>
          }
          @case ('cancel') {
            <form
              [formGroup]="cancelForm"
              novalidate
              class="mt-4"
              data-testid="cancel-form"
              (ngSubmit)="cancel()"
            >
              <mc-form-field
                [fieldId]="id + '-cancel-reason'"
                [label]="text.cancelReasonLabel"
                [error]="cancelError()"
              >
                <textarea
                  [id]="id + '-cancel-reason'"
                  formControlName="reason"
                  rows="3"
                  maxlength="255"
                  [class]="inputClass + ' h-auto py-2'"
                  [attr.aria-invalid]="cancelError() !== null"
                  [attr.aria-describedby]="cancelError() ? id + '-cancel-reason-error' : null"
                ></textarea>
              </mc-form-field>
              @if (banner(); as message) {
                <p
                  role="alert"
                  class="mt-3 rounded-control bg-danger-tint px-3 py-2 text-sm text-text"
                >
                  {{ message }}
                </p>
              }
              <div class="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  data-testid="detail-back"
                  [class]="secondaryClass"
                  (click)="back()"
                >
                  {{ text.back }}
                </button>
                <button
                  type="submit"
                  data-testid="cancel-submit"
                  [class]="dangerClass"
                  [disabled]="pending()"
                >
                  @if (pending()) {
                    <span [class]="spinnerClass" aria-hidden="true"></span>
                  }
                  {{ text.cancelSubmit }}
                </button>
              </div>
            </form>
          }
        }
      }
    </mc-modal-dialog>
  `,
})
export class AppointmentDetailDialog implements OnInit {
  readonly appointmentId = input.required<string>();
  readonly rights = input.required<AgendaRights>();

  /** The appointment changed (confirmed, moved, cancelled): the calendar reloads. */
  readonly changed = output();
  readonly closed = output();

  protected readonly text = fr.pages.agenda.detail;
  protected readonly formText = fr.pages.agenda.form;
  protected readonly agendaText = fr.pages.agenda;
  protected readonly badgeTones = STATUS_BADGE_TONES;
  protected readonly id = `mc-appointment-detail-${nextId++}`;
  protected readonly historyId = `${this.id}-history`;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;

  private readonly api = inject(Api);
  private readonly notifications = inject(NotificationService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly fb = inject(FormBuilder).nonNullable;

  protected readonly appointment = signal<Detail | null>(null);
  protected readonly loading = signal(true);
  protected readonly showSkeleton = signal(false);
  protected readonly loadError = signal(false);
  protected readonly mode = signal<Mode>('view');
  protected readonly pending = signal(false);
  protected readonly banner = signal<string | null>(null);
  protected readonly suggestions = signal<readonly SlotSuggestion[] | null>(null);

  protected readonly slotForm = this.fb.group({
    date: ['', Validators.required],
    time: ['', [Validators.required, timeValidator]],
    duration: [20, [Validators.required, durationValidator]],
  });
  protected readonly cancelForm = this.fb.group({ reason: ['', Validators.required] });

  /** EF-30; tolerant of a payload without history (fields the role may not receive). */
  protected readonly history = computed(
    () => (this.appointment() as Partial<Detail> | null)?.history ?? [],
  );
  protected readonly name = computed(() => {
    const appt = this.appointment();
    return appt ? patientLabel(appt) : '';
  });
  protected readonly heading = computed(() => {
    const appt = this.appointment();
    if (this.mode() === 'cancel' && appt) {
      return this.text.cancelHeading(this.name(), formatDate(appt.start), formatTime(appt.start));
    }
    return appt ? `${this.text.heading} · ${this.name()}` : this.text.heading;
  });
  protected readonly when = computed(() => {
    const appt = this.appointment();
    if (!appt) return '';
    return this.text.whenValue(
      formatDate(appt.start),
      formatTime(appt.start),
      formatTime(appt.end),
      durationOf(appt),
    );
  });
  protected readonly locked = computed(() => {
    const appt = this.appointment();
    return !!appt && isLocked(appt.status);
  });
  protected readonly manageable = computed(() => {
    const appt = this.appointment();
    return !!appt && !isLocked(appt.status) && canManageDoctor(this.rights(), appt.doctor);
  });
  protected readonly confirmable = computed(() => {
    const appt = this.appointment();
    return !!appt && canConfirm(appt.status);
  });
  protected readonly cancellable = computed(() => {
    const appt = this.appointment();
    return !!appt && canCancel(appt.status);
  });

  constructor() {
    effect((onCleanup) => {
      if (!this.loading()) {
        this.showSkeleton.set(false);
        return;
      }
      const timer = setTimeout(() => this.showSkeleton.set(true), SKELETON_DELAY_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(false);
    try {
      const appt = await this.api.invoke(
        appointmentsRetrieve,
        { id: this.appointmentId() },
        silentErrors(),
      );
      this.appointment.set(appt);
    } catch {
      this.loadError.set(true);
    } finally {
      this.loading.set(false);
      afterNextRender(() => this.focusInside(), { injector: this.injector });
    }
  }

  /**
   * §9.4 / WCAG 2.4.3: the window opens while its content is still loading, so the focus
   * trap finds nothing to focus and the focus stays on the calendar. Once loaded, move it
   * to « Fermer » (or « Réessayer »), unless the user already moved it inside.
   */
  private focusInside(): void {
    const host = this.host.nativeElement;
    if (host.contains(document.activeElement)) return;
    host
      .querySelector<HTMLElement>('[data-testid="detail-close"], [data-testid="detail-retry"]')
      ?.focus();
  }

  protected statusText = statusLabel;

  /** The first line has no previous status: it is the creation (EF-30). */
  protected historyLine(from: Detail['status'] | '', to: Detail['status']): string {
    return from
      ? this.text.historyLine(statusLabel(from), statusLabel(to))
      : this.text.historyCreated(statusLabel(to));
  }

  protected dateTime(value: string): string {
    return formatDateTime(value).replace(' ', ' à ');
  }

  protected label(slot: SlotSuggestion): string {
    return suggestionLabel(slot);
  }

  protected err(path: 'date' | 'time' | 'duration'): string | null {
    return controlError(this.slotForm.get(path));
  }

  protected invalid(path: 'date' | 'time' | 'duration'): boolean {
    return this.err(path) !== null;
  }

  protected describe(path: 'date' | 'time' | 'duration', fieldId: string): string | null {
    return describedBy(fieldId, false, this.err(path));
  }

  protected cancelError(): string | null {
    return controlError(this.cancelForm.controls.reason);
  }

  protected openReschedule(): void {
    const appt = this.appointment();
    if (!appt) return;
    const wall = toClinicWall(appt.start);
    this.slotForm.reset({ date: wallDate(wall), time: wallTime(wall), duration: durationOf(appt) });
    this.banner.set(null);
    this.suggestions.set(null);
    this.mode.set('reschedule');
  }

  protected openCancel(): void {
    this.cancelForm.reset({ reason: '' });
    this.banner.set(null);
    this.mode.set('cancel');
  }

  protected back(): void {
    this.banner.set(null);
    this.suggestions.set(null);
    this.mode.set('view');
  }

  protected pick(slot: SlotSuggestion): void {
    const wall = toClinicWall(slot.start);
    this.slotForm.patchValue({ date: wallDate(wall), time: wallTime(wall) });
    this.banner.set(null);
    this.suggestions.set(null);
    this.host.nativeElement
      .querySelector<HTMLElement>('[data-testid="reschedule-submit"]')
      ?.focus();
  }

  protected async confirm(): Promise<void> {
    const appt = this.appointment();
    if (!appt) return;
    await this.run(async () => {
      const updated = await this.api.invoke(
        appointmentsConfirmCreate,
        { id: appt.id, body: { version: appt.version } },
        silentErrors(),
      );
      this.notifications.success(this.text.confirmed(this.name()));
      this.changed.emit();
      this.appointment.set({ ...appt, ...updated });
      await this.load();
    });
  }

  protected async reschedule(): Promise<void> {
    this.slotForm.markAllAsTouched();
    if (this.slotForm.invalid) {
      focusFirstInvalid(this.host.nativeElement, this.injector);
      return;
    }
    const appt = this.appointment();
    if (!appt) return;
    const value = this.slotForm.getRawValue();
    await this.run(async () => {
      const updated = await this.api.invoke(
        appointmentsPartialUpdate,
        {
          id: appt.id,
          body: {
            start: fromClinicWall(wallAt(value.date, value.time)),
            duration: Number(value.duration),
            version: appt.version,
          },
        },
        silentErrors(),
      );
      this.notifications.success(movedMessage(this.name(), updated.start));
      this.changed.emit();
      this.closed.emit();
    }, this.slotForm);
  }

  protected async cancel(): Promise<void> {
    this.cancelForm.markAllAsTouched();
    const reason = this.cancelForm.controls.reason.value.trim();
    if (!reason) {
      this.cancelForm.controls.reason.setErrors({ required: true });
      focusFirstInvalid(this.host.nativeElement, this.injector);
      return;
    }
    const appt = this.appointment();
    if (!appt) return;
    await this.run(async () => {
      await this.api.invoke(
        appointmentsCancelCreate,
        { id: appt.id, body: { reason, version: appt.version } },
        silentErrors(),
      );
      this.notifications.success(this.text.cancelled(this.name()));
      this.changed.emit();
      this.closed.emit();
    }, this.cancelForm);
  }

  /** One write at a time; 409 conflicts list the free slots, a stale version reloads. */
  private async run(
    action: () => Promise<void>,
    form?: typeof this.slotForm | typeof this.cancelForm,
  ): Promise<void> {
    if (this.pending()) return;
    this.pending.set(true);
    this.banner.set(null);
    this.suggestions.set(null);
    try {
      await action();
    } catch (failure) {
      this.handle(asApiError(failure), form);
    } finally {
      this.pending.set(false);
    }
  }

  private handle(error: ApiError, form?: typeof this.slotForm | typeof this.cancelForm): void {
    if (isSlotConflict(error)) {
      this.banner.set(error.message);
      this.suggestions.set(conflictSuggestions(error));
    } else if (error.status === 400 && form) {
      const unmatched = applyServerErrors(form, error);
      if (unmatched.length) this.banner.set(unmatched.join(' '));
    } else {
      this.banner.set(error.message);
      if (error.status === 409) {
        // Stale version or a status changed meanwhile: show the current state.
        this.changed.emit();
        this.mode.set('view');
        void this.load();
      }
    }
  }
}
