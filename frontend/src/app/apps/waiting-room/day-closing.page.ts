import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { interval } from 'rxjs';

import { Api, appointmentsDayClosing, appointmentsDayClosingList } from '../../core/api';
import { Appointment } from '../../core/api/models/appointment';
import { AuthService } from '../../core/auth/auth.service';
import { hasRole } from '../../core/auth/roles';
import { asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { DANGER_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../../ui/buttons/button-classes';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import { formatTime } from '../../ui/format/format';
import { BulkAction, BulkActionEvent, ListView } from '../../ui/list-view/list-view';
import { ListColumn } from '../../ui/list-view/list-view.model';
import { WAITING_ROOM_URL, hasStarted, patientName, patientUrl } from './waiting-room.model';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = fr.pages.waitingRoom.dayClosing;
/** A row moves to the closing list once its start is passed, without a reload (RG-12). */
const CLOCK_MS = 30_000;

const COLUMNS: readonly ListColumn<Appointment>[] = [
  { key: 'patient', label: text.columns.patient, avatar: true, value: patientName },
  {
    key: 'file_number',
    label: text.columns.fileNumber,
    muted: true,
    value: (row) => row.patient.file_number,
  },
  { key: 'start', label: text.columns.time, value: (row) => formatTime(row.start) },
  { key: 'type', label: text.columns.type, value: (row) => row.type_label },
  { key: 'doctor', label: text.columns.doctor, value: (row) => row.doctor_name },
];

/**
 * Day-closing wizard (EF-32, D-47): today's appointments still « Confirmé ». The started
 * ones are selected and marked « Absent » after a confirmation naming them, all or nothing;
 * the others are listed apart, they cannot be marked absent before their start (RG-12).
 * « Terminé » is reached only through the consultation.
 */
@Component({
  selector: 'mc-day-closing-page',
  imports: [ListView, ModalDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col' },
  template: `
    <section class="px-5 pt-5 pb-3.5">
      <h1 class="font-display text-24 font-extrabold tracking-tight text-text">
        {{ text.title }}
      </h1>
      <p class="mt-1 max-w-3xl text-13 text-text-muted">{{ text.intro }}</p>
    </section>
    <div class="flex flex-col gap-6 px-5 pb-6">
      <mc-list-view
        data-testid="closing-list"
        [caption]="text.caption"
        [columns]="columns"
        [rows]="started()"
        [rowId]="rowId"
        [rowLabel]="rowLabel"
        [rowLink]="rowLink"
        [loading]="loading()"
        [error]="error()"
        [errorTitle]="text.loadError"
        [emptyTitle]="text.emptyTitle"
        [emptyBody]="text.emptyBody"
        [emptyActionLabel]="text.emptyAction"
        [emptyActionLink]="waitingRoomUrl"
        [bulkActions]="bulkActions"
        (bulkAction)="onBulkAction($event)"
        (retry)="reload()"
      />
      @if (notStarted().length > 0) {
        <section data-testid="not-started">
          <h2 class="text-15 font-bold text-text">{{ text.notStartedCaption }}</h2>
          <p class="mt-1 mb-3 text-13 text-text-muted">{{ text.notStartedBody }}</p>
          <mc-list-view
            [caption]="text.notStartedCaption"
            [columns]="columns"
            [rows]="notStarted()"
            [rowId]="rowId"
            [rowLabel]="rowLabel"
            [rowLink]="rowLink"
            [emptyTitle]="text.emptyTitle"
          />
        </section>
      }
    </div>
    <mc-modal-dialog
      [open]="confirming().length > 0"
      [heading]="text.confirmHeading(confirming().length)"
      dialogRole="alertdialog"
      [dismissible]="!submitting()"
      (dismissed)="confirming.set([])"
    >
      <div body>
        <p>{{ text.confirmBody }}</p>
        <ul class="mt-2 list-disc ps-5 text-text" data-testid="confirm-names">
          @for (row of confirming(); track row.id) {
            <li>{{ rowLabel(row) }} · {{ time(row) }}</li>
          }
        </ul>
      </div>
      <div class="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          [class]="secondaryClass + ' h-10 px-4'"
          [disabled]="submitting()"
          (click)="confirming.set([])"
        >
          {{ text.cancel }}
        </button>
        <button
          type="button"
          data-testid="confirm-absent"
          [class]="dangerClass + ' h-10 px-4'"
          [disabled]="submitting()"
          (click)="submit()"
        >
          {{ text.confirmSubmit(confirming().length) }}
        </button>
      </div>
    </mc-modal-dialog>
  `,
})
export class DayClosingPage {
  private readonly api = inject(Api);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly notifications = inject(NotificationService);

  protected readonly text = text;
  protected readonly columns = COLUMNS;
  protected readonly waitingRoomUrl = WAITING_ROOM_URL;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly bulkActions: readonly BulkAction[] = [
    { id: 'no_show', label: text.markAbsent, danger: true },
  ];
  protected readonly rowId = (row: Appointment): string => row.id;
  protected readonly rowLabel = patientName;
  protected readonly rowLink = patientUrl;

  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  /** Same doctor as the board (`?doctor=`); a doctor starts on their own appointments. */
  private readonly doctor = computed(() => {
    const value = this.params().get('doctor');
    if (value === null) {
      const user = this.auth.user();
      return user && hasRole(user.roles, 'MEDECIN') ? user.id : '';
    }
    return UUID_PATTERN.test(value) ? value : '';
  });

  private readonly rows = signal<readonly Appointment[]>([]);
  private readonly now = signal(new Date());
  protected readonly started = computed(() =>
    this.rows().filter((row) => hasStarted(row, this.now())),
  );
  protected readonly notStarted = computed(() =>
    this.rows().filter((row) => !hasStarted(row, this.now())),
  );
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  protected readonly confirming = signal<readonly Appointment[]>([]);
  protected readonly submitting = signal(false);
  private request = 0;

  constructor() {
    interval(CLOCK_MS)
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.now.set(new Date()));
    effect(() => {
      this.doctor();
      void this.load();
    });
  }

  reload(): void {
    void this.load();
  }

  protected time(row: Appointment): string {
    return formatTime(row.start);
  }

  protected onBulkAction(event: BulkActionEvent<Appointment>): void {
    if (event.action === 'no_show' && event.rows.length > 0) {
      this.confirming.set(event.rows);
    }
  }

  /** EF-32: every confirmed row → « Absent », all or nothing, each with its version (RG-26). */
  protected async submit(): Promise<void> {
    const rows = this.confirming();
    this.submitting.set(true);
    try {
      await this.api.invoke(
        appointmentsDayClosing,
        { body: { items: rows.map((row) => ({ id: row.id, version: row.version })) } },
        silentErrors(),
      );
      this.notifications.success(text.done(rows.length));
      this.confirming.set([]);
      await this.load();
    } catch (failure: unknown) {
      const error = asApiError(failure);
      if (error.status === 401) {
        return; // The session-expired flow takes over (T-12).
      }
      this.confirming.set([]);
      this.notifications.error(error.status === 409 ? text.conflict : error.message);
      if (error.status === 409) {
        await this.load();
      }
    } finally {
      this.submitting.set(false);
    }
  }

  private async load(): Promise<void> {
    const request = ++this.request;
    const doctor = this.doctor();
    this.loading.set(true);
    try {
      const rows = await this.api.invoke(
        appointmentsDayClosingList,
        doctor ? { doctor } : {},
        silentErrors(),
      );
      if (request !== this.request) return;
      this.now.set(new Date());
      this.rows.set(rows);
      this.error.set(false);
    } catch {
      if (request !== this.request) return;
      this.error.set(true);
    } finally {
      if (request === this.request) this.loading.set(false);
    }
  }
}
