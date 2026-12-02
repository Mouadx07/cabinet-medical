import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  untracked,
} from '@angular/core';

import { Api, appointmentsList } from '../../../core/api';
import { APPOINTMENT_STATUS_ENUM } from '../../../core/api/models/appointment-status-enum-array';
import { Appointment } from '../../../core/api/models/appointment';
import { silentErrors } from '../../../core/http/http-context';
import { fr } from '../../../i18n/fr';
import { SECONDARY_BUTTON_CLASS } from '../../../ui/buttons/button-classes';
import { ListView } from '../../../ui/list-view/list-view';
import { ListColumn, StatusOption } from '../../../ui/list-view/list-view.model';
import { AGENDA_URL, STATUS_BADGE_TONES, statusLabel } from '../../agenda/agenda.model';
import { PagedList } from './paged-list';

const text = fr.pages.patients.record.appointments;

const STATUS_OPTIONS: Readonly<Record<string, StatusOption>> = Object.fromEntries(
  APPOINTMENT_STATUS_ENUM.map((status) => [
    status,
    { label: statusLabel(status), tone: STATUS_BADGE_TONES[status] },
  ]),
);

const COLUMNS: readonly ListColumn<Appointment>[] = [
  { key: 'start', label: text.columns.start, type: 'datetime' },
  { key: 'doctor_name', label: text.columns.doctor },
  { key: 'type_label', label: text.columns.type },
  { key: 'status', label: text.columns.status, type: 'status', statuses: STATUS_OPTIONS },
];

/** « Rendez-vous » tab of the patient form (doctor and secretary), page by page. */
@Component({
  selector: 'mc-appointments-tab',
  imports: [ListView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3' },
  template: `
    <mc-list-view
      data-testid="appointments-list"
      [caption]="text.caption"
      [columns]="columns"
      [rows]="list.rows()"
      [rowId]="rowId"
      [rowLabel]="rowLabel"
      [loading]="list.loading()"
      [error]="list.error()"
      [errorTitle]="text.loadError"
      [emptyTitle]="text.emptyTitle"
      [emptyBody]="text.emptyBody"
      [emptyActionLabel]="text.emptyAction"
      [emptyActionLink]="agendaUrl"
      (retry)="list.load()"
    />
    @if (list.hasMore() && !list.loading()) {
      <button type="button" class="self-start" [class]="secondaryClass" (click)="list.load(true)">
        {{ more }}
      </button>
    }
  `,
})
export class AppointmentsTab {
  readonly patientId = input.required<string>();

  protected readonly text = text;
  protected readonly more = fr.pages.patients.record.more;
  protected readonly columns = COLUMNS;
  protected readonly agendaUrl = AGENDA_URL;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly rowId = (row: Appointment): string => row.id;
  protected readonly rowLabel = (row: Appointment): string => row.type_label;

  private readonly api = inject(Api);
  protected readonly list = new PagedList<Appointment>((page) =>
    this.api.invoke(appointmentsList, { patient: this.patientId(), page }, silentErrors()),
  );

  constructor() {
    effect(() => {
      this.patientId();
      untracked(() => void this.list.load());
    });
  }
}
