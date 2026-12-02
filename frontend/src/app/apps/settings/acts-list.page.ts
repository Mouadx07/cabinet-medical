import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { Api, settingsActsList } from '../../core/api';
import { Act } from '../../core/api/models/act';
import { SettingsActsList$Params } from '../../core/api/fn/settings/settings-acts-list';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { ControlPanel, Crumb } from '../../ui/control-panel/control-panel';
import { ControlPanelState } from '../../ui/control-panel/control-panel.state';
import { ListView } from '../../ui/list-view/list-view';
import {
  ACTS_URL,
  ACT_COLUMNS,
  ACT_FILTERS,
  SETTINGS_URL,
  actName,
  actsListParams,
  newUrl,
  recordUrl,
} from './settings.model';
import { pagedList } from './settings-state';

/** Act catalog (EF-45): code, label, price in MAD, active or not. Responsable only. */
@Component({
  selector: 'mc-acts-list-page',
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
      favoritesKey="settings-acts"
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
export class ActsListPage {
  protected readonly text = fr.pages.settings.acts;
  protected readonly common = fr.pages.settings;
  protected readonly breadcrumb: readonly Crumb[] = [
    { label: fr.apps.settings, link: SETTINGS_URL },
    { label: fr.pages.settings.menus.acts },
  ];
  protected readonly newLink = newUrl(ACTS_URL);
  protected readonly filters = ACT_FILTERS;
  protected readonly columns = ACT_COLUMNS;
  protected readonly rowId = (act: Act): string => act.id;
  protected readonly rowLabel = actName;
  protected readonly rowLink = (act: Act): string => recordUrl(ACTS_URL, act);

  private readonly api = inject(Api);
  protected readonly list = pagedList((params: SettingsActsList$Params) =>
    this.api.invoke(settingsActsList, params, silentErrors()),
  );

  protected onState(state: ControlPanelState): void {
    const params = actsListParams(state);
    this.list.load(params, !!(params.search || params.status));
  }
}
