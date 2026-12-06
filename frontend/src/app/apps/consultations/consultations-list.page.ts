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

import { Api, consultationsList } from '../../core/api';
import { ConsultationsList$Params } from '../../core/api/fn/consultations/consultations-list';
import { Consultation } from '../../core/api/models/consultation';
import { AuthService } from '../../core/auth/auth.service';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { ControlPanel, Crumb } from '../../ui/control-panel/control-panel';
import { ControlPanelState } from '../../ui/control-panel/control-panel.state';
import { ListView } from '../../ui/list-view/list-view';
import {
  CONSULTATION_COLUMNS,
  CONSULTATION_FILTERS,
  consultationRowLabel,
  consultationsListParams,
} from './consultations-list.model';
import { WAITING_ROOM_URL, consultationUrl } from './consultations.model';

interface PageData {
  readonly rows: readonly Consultation[];
  readonly count: number;
}

/**
 * Consultation list (M-06), doctor only (RG-30): every consultation of the clinic, most recent
 * first, 25 per page. Filters: status, « Mes consultations », period (today, this month);
 * search on the patient (name, file number, CIN, phone, EF-15). A consultation starts from the
 * waiting room or the record (EF-33), so the list has no « Nouveau » button.
 */
@Component({
  selector: 'mc-consultations-list-page',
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
      favoritesKey="consultations"
      (stateChange)="panel.set($event)"
    />
    <div class="flex flex-col gap-3 px-5 pb-6">
      <mc-list-view
        data-testid="consultations-list"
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
        [emptyActionLink]="filtered() ? null : waitingRoomUrl"
        (retry)="reload()"
      />
    </div>
  `,
})
export class ConsultationsListPage {
  protected readonly text = fr.pages.consultations.list;
  protected readonly filters = CONSULTATION_FILTERS;
  protected readonly columns = CONSULTATION_COLUMNS;
  protected readonly waitingRoomUrl = WAITING_ROOM_URL;
  protected readonly breadcrumb: readonly Crumb[] = [{ label: fr.apps.consultations }];
  protected readonly rowId = (consultation: Consultation): string => consultation.id;
  protected readonly rowLabel = consultationRowLabel;
  protected readonly rowLink = (consultation: Consultation): string =>
    consultationUrl(consultation.id);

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

  private readonly queries = new Subject<{ params: ConsultationsList$Params; key: string }>();
  private lastParams: ConsultationsList$Params | null = null;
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
          from(this.api.invoke(consultationsList, params, silentErrors())).pipe(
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
      const params = consultationsListParams(state, this.auth.user()?.id ?? null);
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
