import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, catchError, distinctUntilChanged, from, map, of, switchMap, tap } from 'rxjs';

import { Api, usersList } from '../../core/api';
import { User } from '../../core/api/models/user';
import { UsersList$Params } from '../../core/api/fn/users/users-list';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { ControlPanel, Crumb } from '../../ui/control-panel/control-panel';
import { ControlPanelState } from '../../ui/control-panel/control-panel.state';
import { ListView } from '../../ui/list-view/list-view';
import { NEW_USER_URL, USER_COLUMNS, USER_FILTERS, userUrl, usersListParams } from './users.model';

/**
 * Account list of the administrator (EF-11): search by name or e-mail, role and status
 * filters, 25 per page (D-05). Every change of the control panel reloads the page from
 * the API; a newer query cancels an older one still pending.
 */
@Component({
  selector: 'mc-users-list-page',
  imports: [ControlPanel, ListView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col' },
  template: `
    <mc-control-panel
      [breadcrumb]="breadcrumb"
      [newLabel]="text.newUser"
      [newLink]="newUrl"
      [searchLabel]="text.searchLabel"
      [searchPlaceholder]="text.searchPlaceholder"
      [filters]="filters"
      [singleSearch]="true"
      [total]="total()"
      favoritesKey="users"
      (stateChange)="onState($event)"
    />
    <div class="px-5 pb-6">
      <mc-list-view
        [caption]="text.caption"
        [columns]="columns"
        [rows]="rows()"
        [rowId]="rowId"
        [rowLabel]="rowLabel"
        [rowLink]="rowLink"
        [loading]="loading()"
        [error]="error()"
        [errorTitle]="text.loadError"
        [emptyTitle]="filtered() ? text.emptyFilteredTitle : text.emptyTitle"
        [emptyBody]="filtered() ? text.emptyFilteredBody : text.emptyBody"
        [emptyActionLabel]="text.newUser"
        [emptyActionLink]="newUrl"
        (retry)="reload()"
      />
    </div>
  `,
})
export class UsersListPage {
  protected readonly text = fr.pages.users;
  protected readonly breadcrumb: readonly Crumb[] = [{ label: fr.apps.users }];
  protected readonly newUrl = NEW_USER_URL;
  protected readonly filters = USER_FILTERS;
  protected readonly columns = USER_COLUMNS;
  protected readonly rowId = (user: User): string => user.id;
  protected readonly rowLabel = (user: User): string => user.full_name || user.email;
  protected readonly rowLink = (user: User): string => userUrl(user);

  protected readonly rows = signal<readonly User[]>([]);
  protected readonly total = signal<number | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  protected readonly filtered = signal(false);

  private readonly api = inject(Api);
  private readonly queries = new Subject<{ params: UsersList$Params; key: string }>();
  private lastParams: UsersList$Params | null = null;
  private retries = 0;

  constructor() {
    this.queries
      .pipe(
        // The control panel emits on every URL change; the same query is loaded once.
        distinctUntilChanged((a, b) => a.key === b.key),
        tap(() => {
          this.loading.set(true);
          this.error.set(false);
        }),
        switchMap(({ params }) =>
          from(this.api.invoke(usersList, params, silentErrors())).pipe(
            map((page) => ({ page })),
            catchError(() => of({ page: null })),
          ),
        ),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe(({ page }) => {
        this.loading.set(false);
        if (page === null) {
          this.error.set(true);
          this.rows.set([]);
          return;
        }
        this.rows.set(page.results);
        this.total.set(page.count);
      });
  }

  protected onState(state: ControlPanelState): void {
    const params = usersListParams(state);
    this.lastParams = params;
    this.filtered.set(!!(params.search || params.role || params.status));
    this.queries.next({ params, key: JSON.stringify(params) });
  }

  /** « Réessayer » after a load error: same query again. */
  protected reload(): void {
    if (this.lastParams) {
      // A fresh key so the identical query is not filtered out.
      this.queries.next({ params: this.lastParams, key: `retry-${++this.retries}` });
    }
  }
}
