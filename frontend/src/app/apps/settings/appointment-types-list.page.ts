import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { Api, settingsAppointmentTypesList } from '../../core/api';
import { AppointmentType } from '../../core/api/models/appointment-type';
import { SettingsAppointmentTypesList$Params } from '../../core/api/fn/settings/settings-appointment-types-list';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { ControlPanel, Crumb } from '../../ui/control-panel/control-panel';
import { ControlPanelState } from '../../ui/control-panel/control-panel.state';
import { ListView } from '../../ui/list-view/list-view';
import {
  SETTINGS_URL,
  TYPES_URL,
  TYPE_COLUMNS,
  TYPE_FILTERS,
  newUrl,
  recordUrl,
  typesListParams,
} from './settings.model';
import { pagedList } from './settings-state';

/** Appointment types with their default duration (EF-61). Responsable only. */
@Component({
  selector: 'mc-appointment-types-list-page',
  imports: [ControlPanel, ListView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col' },
  template: `
    <mc-control-panel
      [breadcrumb]="breadcrumb"
      [newLabel]="text.newLabel"
      [newLink]="newLink"
      [searchLabel]="text.searchLabel"
      [searchPlaceholder]="text.searchPlaceholder"
      [filters]="filters"
      [singleSearch]="true"
      [total]="list.total()"
      favoritesKey="settings-types"
      (stateChange)="onState($event)"
    />
    <div class="px-5 pb-6">
      <mc-list-view
        [caption]="text.caption"
        [columns]="columns"
        [rows]="list.rows()"
        [rowId]="rowId"
        [rowLabel]="rowLabel"
        [rowLink]="rowLink"
        [loading]="list.loading()"
        [error]="list.error()"
        [errorTitle]="text.loadError"
        [emptyTitle]="list.filtered() ? common.emptyFilteredTitle : text.emptyTitle"
        [emptyBody]="list.filtered() ? common.emptyFilteredBody : text.emptyBody"
        [emptyActionLabel]="text.newLabel"
        [emptyActionLink]="newLink"
        (retry)="list.reload()"
      />
    </div>
  `,
})
export class AppointmentTypesListPage {
  protected readonly text = fr.pages.settings.types;
  protected readonly common = fr.pages.settings;
  protected readonly breadcrumb: readonly Crumb[] = [
    { label: fr.apps.settings, link: SETTINGS_URL },
    { label: fr.pages.settings.menus.types },
  ];
  protected readonly newLink = newUrl(TYPES_URL);
  protected readonly filters = TYPE_FILTERS;
  protected readonly columns = TYPE_COLUMNS;
  protected readonly rowId = (row: AppointmentType): string => row.id;
  protected readonly rowLabel = (row: AppointmentType): string => row.label;
  protected readonly rowLink = (row: AppointmentType): string => recordUrl(TYPES_URL, row);

  private readonly api = inject(Api);
  protected readonly list = pagedList((params: SettingsAppointmentTypesList$Params) =>
    this.api.invoke(settingsAppointmentTypesList, params, silentErrors()),
  );

  protected onState(state: ControlPanelState): void {
    const params = typesListParams(state);
    this.list.load(params, !!(params.search || params.status));
  }
}
