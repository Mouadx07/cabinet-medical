import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  untracked,
} from '@angular/core';

import { Api, consultationsList } from '../../../core/api';
import { consultationUrl } from '../../consultations/consultations.model';
import { Consultation } from '../../../core/api/models/consultation';
import { silentErrors } from '../../../core/http/http-context';
import { fr } from '../../../i18n/fr';
import { SECONDARY_BUTTON_CLASS } from '../../../ui/buttons/button-classes';
import { ListView } from '../../../ui/list-view/list-view';
import { ListColumn } from '../../../ui/list-view/list-view.model';
import { PagedList } from './paged-list';

const text = fr.pages.patients.record.consultations;

const COLUMNS: readonly ListColumn<Consultation>[] = [
  { key: 'date', label: text.columns.date, type: 'datetime' },
  { key: 'doctor_name', label: text.columns.doctor },
  { key: 'visit_reason', label: text.columns.reason },
  { key: 'diagnosis', label: text.columns.diagnosis },
  {
    key: 'status',
    label: text.columns.status,
    type: 'status',
    statuses: {
      draft: { label: text.statuses.draft, tone: 'warning' },
      finalized: { label: text.statuses.finalized, tone: 'success' },
    },
  },
];

/** « Consultations » tab of the patient form, doctor only (RG-30), most recent first. */
@Component({
  selector: 'mc-consultations-tab',
  imports: [ListView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3' },
  template: `
    <mc-list-view
      data-testid="consultations-list"
      [caption]="text.caption"
      [columns]="columns"
      [rows]="list.rows()"
      [rowId]="rowId"
      [rowLabel]="rowLabel"
      [rowLink]="rowLink"
      [loading]="list.loading()"
      [error]="list.error()"
      [errorTitle]="text.loadError"
      [emptyTitle]="text.emptyTitle"
      [emptyBody]="text.emptyBody"
      (retry)="list.load()"
    />
    @if (list.hasMore() && !list.loading()) {
      <button type="button" class="self-start" [class]="secondaryClass" (click)="list.load(true)">
        {{ more }}
      </button>
    }
  `,
})
export class ConsultationsTab {
  readonly patientId = input.required<string>();

  protected readonly text = text;
  protected readonly more = fr.pages.patients.record.more;
  protected readonly columns = COLUMNS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly rowId = (row: Consultation): string => row.id;
  protected readonly rowLabel = (row: Consultation): string => row.visit_reason || row.id;
  /** Opens the consultation workspace (T-32). */
  protected readonly rowLink = (row: Consultation): string => consultationUrl(row.id);

  private readonly api = inject(Api);
  protected readonly list = new PagedList<Consultation>((page) =>
    this.api.invoke(consultationsList, { patient: this.patientId(), page }, silentErrors()),
  );

  constructor() {
    effect(() => {
      this.patientId();
      untracked(() => void this.list.load());
    });
  }
}
