import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { Api, settingsReimbursementRulesList } from '../../core/api';
import { SettingsReimbursementRulesList$Params } from '../../core/api/fn/settings/settings-reimbursement-rules-list';
import { ReimbursementRule } from '../../core/api/models/reimbursement-rule';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { ControlPanel, Crumb } from '../../ui/control-panel/control-panel';
import { ControlPanelState } from '../../ui/control-panel/control-panel.state';
import { ListView } from '../../ui/list-view/list-view';
import {
  RULES_URL,
  RULE_COLUMNS,
  RULE_FILTERS,
  SETTINGS_URL,
  newUrl,
  recordUrl,
  ruleName,
  rulesListParams,
} from './settings.model';
import { pagedList } from './settings-state';

/**
 * AMO reimbursement rules (EF-64, D-60): one per act and organism, with its base, rate and
 * ALD rate; default rules carry « À vérifier auprès de l'ANAM ». Responsable only.
 */
@Component({
  selector: 'mc-reimbursement-rules-list-page',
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
      favoritesKey="settings-rules"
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
export class ReimbursementRulesListPage {
  protected readonly text = fr.pages.settings.rules;
  protected readonly common = fr.pages.settings;
  protected readonly breadcrumb: readonly Crumb[] = [
    { label: fr.apps.settings, link: SETTINGS_URL },
    { label: fr.pages.settings.menus.rules },
  ];
  protected readonly newLink = newUrl(RULES_URL);
  protected readonly filters = RULE_FILTERS;
  protected readonly columns = RULE_COLUMNS;
  protected readonly rowId = (rule: ReimbursementRule): string => rule.id;
  protected readonly rowLabel = ruleName;
  protected readonly rowLink = (rule: ReimbursementRule): string => recordUrl(RULES_URL, rule);

  private readonly api = inject(Api);
  protected readonly list = pagedList((params: SettingsReimbursementRulesList$Params) =>
    this.api.invoke(settingsReimbursementRulesList, params, silentErrors()),
  );

  protected onState(state: ControlPanelState): void {
    const params = rulesListParams(state);
    this.list.load(
      params,
      !!(params.search || params.status || params.organism || params.to_verify),
    );
  }
}
