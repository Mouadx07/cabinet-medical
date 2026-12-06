import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, catchError, distinctUntilChanged, from, map, of, switchMap, tap } from 'rxjs';

import { Api, prescriptionsList } from '../../core/api';
import { PrescriptionsList$Params } from '../../core/api/fn/prescriptions/prescriptions-list';
import { Prescription } from '../../core/api/models/prescription';
import { AuthService } from '../../core/auth/auth.service';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { ControlPanel, Crumb } from '../../ui/control-panel/control-panel';
import { ControlPanelState } from '../../ui/control-panel/control-panel.state';
import { ListView } from '../../ui/list-view/list-view';
import { CONSULTATIONS_URL } from '../consultations/consultations.model';
import {
  PRESCRIPTION_COLUMNS,
  PRESCRIPTION_FILTERS,
  prescriptionRowLabel,
  prescriptionsListParams,
} from './prescriptions-list.model';
import { prescriptionUrl } from './prescriptions.model';

interface PageData {
  readonly rows: readonly Prescription[];
  readonly count: number;
}

/**
 * Prescription list (M-07), doctor only (RG-30): every prescription of the clinic, most recent
 * first, 25 per page; a cancelled one stays listed (RG-17). Filters: status, « Mes
 * ordonnances », creation period (today, this month); search on the patient (EF-15). A
 * prescription is written from its consultation (« Prescrire »), so the list has no « Nouveau ».
 */
@Component({
  selector: 'mc-prescriptions-list-page',
  imports: [ControlPanel, ListView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col' },
  template: `
    <mc-control-panel
      [breadcrumb]="breadcrumb"
      [subtitle]="subtitle()"
      [searchLabel]="text.searchLabel"
      [searchPlaceholder]="text.searchPlaceholder"
      [filters]="filters"
      [singleSearch]="true"
      [total]="total()"
      favoritesKey="prescriptions"
      (stateChange)="panel.set($event)"
    />
    <div class="flex flex-col gap-3 px-5 pb-6">
      <mc-list-view
        data-testid="prescriptions-list"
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
        [emptyActionLabel]="filtered() ? null : text.emptyAction"
        [emptyActionLink]="filtered() ? null : consultationsUrl"
        (retry)="reload()"
      />
    </div>
  `,
})
export class PrescriptionsListPage {
  protected readonly text = fr.pages.prescriptions.list;
  protected readonly filters = PRESCRIPTION_FILTERS;
  protected readonly columns = PRESCRIPTION_COLUMNS;
  protected readonly consultationsUrl = CONSULTATIONS_URL;
  protected readonly breadcrumb: readonly Crumb[] = [{ label: fr.apps.prescriptions }];
  protected readonly rowId = (prescription: Prescription): string => prescription.id;
  protected readonly rowLabel = prescriptionRowLabel;
  protected readonly rowLink = (prescription: Prescription): string =>
    prescriptionUrl(prescription.id);

  private readonly api = inject(Api);
  private readonly auth = inject(AuthService);

  protected readonly panel = signal<ControlPanelState | null>(null);
  protected readonly data = signal<PageData | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  protected readonly filtered = signal(false);

  protected readonly rows = computed(() => this.data()?.rows ?? []);
  protected readonly total = computed(() => this.data()?.count ?? null);
  protected readonly subtitle = computed(() => {
    const total = this.total();
    return total === null ? null : this.text.count(total);
  });

  private readonly queries = new Subject<{ params: PrescriptionsList$Params; key: string }>();
  private lastParams: PrescriptionsList$Params | null = null;
  private retries = 0;

  constructor() {
    this.queries
      .pipe(
        distinctUntilChanged((a, b) => a.key === b.key),
        tap(() => {
          this.loading.set(true);
          this.error.set(false);
        }),
        switchMap(({ params }) =>
          from(this.api.invoke(prescriptionsList, params, silentErrors())).pipe(
            map((page): PageData | null => ({ rows: page.results, count: page.count })),
            catchError(() => of(null)),
          ),
        ),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe((data) => {
        this.loading.set(false);
        this.error.set(data === null);
        this.data.set(data);
      });

    effect(() => {
      const state = this.panel();
      if (!state) return;
      const params = prescriptionsListParams(state, this.auth.user()?.id ?? null);
      this.lastParams = params;
      this.filtered.set(state.filters.length > 0 || state.search.length > 0);
      this.queries.next({ params, key: JSON.stringify(params) });
    });
  }

  /** « Réessayer » after a load error: same query again. */
  protected reload(): void {
    if (this.lastParams) {
      this.queries.next({ params: this.lastParams, key: `retry-${++this.retries}` });
    }
  }
}
