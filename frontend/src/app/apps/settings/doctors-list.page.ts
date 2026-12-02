import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { Api, settingsDoctorsList } from '../../core/api';
import { Doctor } from '../../core/api/models/doctor';
import { SettingsDoctorsList$Params } from '../../core/api/fn/settings/settings-doctors-list';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { ControlPanel, Crumb } from '../../ui/control-panel/control-panel';
import { ControlPanelState } from '../../ui/control-panel/control-panel.state';
import { ListView } from '../../ui/list-view/list-view';
import { DOCTORS_URL, DOCTOR_COLUMNS, SETTINGS_URL, recordUrl } from './settings.model';
import { pagedList } from './settings-state';

/**
 * Doctors of the clinic with their INPE, signature and stamp (D-09, EF-62). Accounts are
 * created by the administrator (Utilisateurs); the Responsable completes their profile.
 */
@Component({
  selector: 'mc-doctors-list-page',
  imports: [ControlPanel, ListView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col' },
  template: `
    <mc-control-panel
      [breadcrumb]="breadcrumb"
      [searchLabel]="text.searchLabel"
      [searchPlaceholder]="text.searchPlaceholder"
      [singleSearch]="true"
      [total]="list.total()"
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
        (retry)="list.reload()"
      />
    </div>
  `,
})
export class DoctorsListPage {
  protected readonly text = fr.pages.settings.doctors;
  protected readonly common = fr.pages.settings;
  protected readonly breadcrumb: readonly Crumb[] = [
    { label: fr.apps.settings, link: SETTINGS_URL },
    { label: fr.pages.settings.menus.doctors },
  ];
  protected readonly columns = DOCTOR_COLUMNS;
  protected readonly rowId = (doctor: Doctor): string => doctor.id;
  protected readonly rowLabel = (doctor: Doctor): string => doctor.full_name;
  protected readonly rowLink = (doctor: Doctor): string => recordUrl(DOCTORS_URL, doctor);

  private readonly api = inject(Api);
  protected readonly list = pagedList((params: SettingsDoctorsList$Params) =>
    this.api.invoke(settingsDoctorsList, params, silentErrors()),
  );

  protected onState(state: ControlPanelState): void {
    const search = state.search.at(-1);
    const params: SettingsDoctorsList$Params = search
      ? { page: state.page, search }
      : { page: state.page };
    this.list.load(params, !!search);
  }
}
