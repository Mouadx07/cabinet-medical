import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { Api, settingsClosuresList } from '../../core/api';
import { Closure } from '../../core/api/models/closure';
import { SettingsClosuresList$Params } from '../../core/api/fn/settings/settings-closures-list';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { ControlPanel, Crumb } from '../../ui/control-panel/control-panel';
import { ControlPanelState } from '../../ui/control-panel/control-panel.state';
import { ListView } from '../../ui/list-view/list-view';
import {
  CLOSURES_URL,
  CLOSURE_COLUMNS,
  CLOSURE_FILTERS,
  SETTINGS_URL,
  closuresListParams,
  newUrl,
  recordUrl,
} from './settings.model';
import { pagedList } from './settings-state';

/**
 * Public holidays (preloaded for 2026–2027), clinic closures and doctors' leaves (EF-60),
 * in date order. Responsable only.
 */
@Component({
  selector: 'mc-closures-list-page',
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
      favoritesKey="settings-closures"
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
export class ClosuresListPage {
  protected readonly text = fr.pages.settings.closures;
  protected readonly common = fr.pages.settings;
  protected readonly breadcrumb: readonly Crumb[] = [
    { label: fr.apps.settings, link: SETTINGS_URL },
    { label: fr.pages.settings.menus.closures },
  ];
  protected readonly newLink = newUrl(CLOSURES_URL);
  protected readonly filters = CLOSURE_FILTERS;
  protected readonly columns = CLOSURE_COLUMNS;
  protected readonly rowId = (closure: Closure): string => closure.id;
  protected readonly rowLabel = (closure: Closure): string => closure.reason;
  protected readonly rowLink = (closure: Closure): string => recordUrl(CLOSURES_URL, closure);

  private readonly api = inject(Api);
  protected readonly list = pagedList((params: SettingsClosuresList$Params) =>
    this.api.invoke(settingsClosuresList, params, silentErrors()),
  );

  protected onState(state: ControlPanelState): void {
    const params = closuresListParams(state);
    this.list.load(params, !!(params.search || params.kind || params.status || params.upcoming));
  }
}
