import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { Subject, catchError, distinctUntilChanged, from, map, of, switchMap, tap } from 'rxjs';

import { Api, patientsList } from '../../core/api';
import { PatientsList$Params } from '../../core/api/fn/patients/patients-list';
import { Patient } from '../../core/api/models/patient';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { ControlPanel, Crumb } from '../../ui/control-panel/control-panel';
import { ControlPanelState, ViewMode } from '../../ui/control-panel/control-panel.state';
import { KanbanCard, KanbanStatus, KanbanTag } from '../../ui/kanban-view/kanban-card';
import { KanbanCardTemplate, KanbanView } from '../../ui/kanban-view/kanban-view';
import { formatPhone } from '../../ui/format/format';
import { ListView } from '../../ui/list-view/list-view';
import { SORT_QUERY_KEY, parseSort } from '../../ui/list-view/list-view.model';
import {
  COVERAGE_FILTERS,
  KANBAN_COLUMNS,
  NEW_PATIENT_URL,
  PATIENT_COLUMNS,
  PATIENT_FILTERS,
  PATIENT_STATUSES,
  ageLabel,
  coverageLabel,
  coverageTone,
  patientName,
  patientUrl,
  patientsListParams,
} from './patients.model';

const VIEWS: readonly ViewMode[] = ['list', 'kanban'];

/**
 * Patient list (EF-14, EF-15, EF-17): search without accents or case on name, phone, CIN
 * and file number, coverage filter, sortable columns, 25 per page, list or kanban (cards by
 * coverage). Route data `archived` gives the « Archivés » screen: archived files only, no
 * creation from there. Every change of the URL reloads the page from the API; a newer query
 * cancels an older one still pending.
 */
@Component({
  selector: 'mc-patients-list-page',
  imports: [ControlPanel, KanbanCard, KanbanCardTemplate, KanbanView, ListView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col' },
  template: `
    <mc-control-panel
      [breadcrumb]="breadcrumb()"
      [subtitle]="subtitle()"
      [newLabel]="archived() ? null : text.newPatient"
      [newLink]="archived() ? null : newUrl"
      [searchLabel]="text.searchLabel"
      [searchPlaceholder]="text.searchPlaceholder"
      [filters]="archived() ? coverageFilters : filters"
      [views]="views"
      [singleSearch]="true"
      [total]="total()"
      [favoritesKey]="archived() ? 'patients-archived' : 'patients'"
      (stateChange)="onState($event)"
    />
    <div class="px-5 pb-6">
      @if (view() === 'kanban') {
        <mc-kanban-view
          [caption]="text.kanbanCaption"
          [columns]="kanbanColumns"
          [cards]="rows()"
          [cardId]="rowId"
          [cardLabel]="rowLabel"
          [columnOf]="columnOf"
          [loading]="loading()"
          [error]="error()"
          [errorTitle]="text.loadError"
          [emptyTitle]="emptyTitle()"
          [emptyBody]="emptyBody()"
          [emptyActionLabel]="emptyActionLabel()"
          [emptyActionLink]="emptyActionLabel() ? newUrl : null"
          (retry)="reload()"
        >
          <ng-template [mcKanbanCard]="rows()" let-patient>
            <mc-kanban-card
              [title]="rowLabel(patient)"
              [subtitle]="cardSubtitle(patient)"
              [link]="rowLink(patient)"
              [tags]="cardTags(patient)"
              [status]="cardStatus(patient)"
            />
          </ng-template>
        </mc-kanban-view>
      } @else {
        <mc-list-view
          [caption]="archived() ? text.archivedCaption : text.caption"
          [columns]="columns"
          [rows]="rows()"
          [rowId]="rowId"
          [rowLabel]="rowLabel"
          [rowLink]="rowLink"
          [loading]="loading()"
          [error]="error()"
          [errorTitle]="text.loadError"
          [emptyTitle]="emptyTitle()"
          [emptyBody]="emptyBody()"
          [emptyActionLabel]="emptyActionLabel()"
          [emptyActionLink]="emptyActionLabel() ? newUrl : null"
          (retry)="reload()"
        />
      }
    </div>
  `,
})
export class PatientsListPage {
  /** Route data: the « Archivés » screen (EF-17). */
  readonly archived = input(false);

  protected readonly text = fr.pages.patients;
  protected readonly newUrl = NEW_PATIENT_URL;
  protected readonly filters = PATIENT_FILTERS;
  protected readonly coverageFilters = COVERAGE_FILTERS;
  protected readonly columns = PATIENT_COLUMNS;
  protected readonly views = VIEWS;
  protected readonly kanbanColumns = KANBAN_COLUMNS;
  protected readonly rowId = (patient: Patient): string => patient.id;
  protected readonly rowLabel = (patient: Patient): string => patientName(patient);
  protected readonly rowLink = (patient: Patient): string => patientUrl(patient);
  protected readonly columnOf = (patient: Patient): string => patient.coverage_organism;

  protected readonly breadcrumb = computed<readonly Crumb[]>(() => [
    { label: this.archived() ? this.text.archivedTitle : fr.apps.patients },
  ]);
  protected readonly rows = signal<readonly Patient[]>([]);
  protected readonly total = signal<number | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  protected readonly filtered = signal(false);
  protected readonly view = signal<ViewMode>('list');

  protected readonly subtitle = computed(() => {
    const total = this.total();
    if (total === null || this.filtered()) return null;
    return this.archived() ? this.text.archivedCount(total) : this.text.activeCount(total);
  });
  protected readonly emptyTitle = computed(() =>
    this.filtered()
      ? this.text.emptyFilteredTitle
      : this.archived()
        ? this.text.emptyArchivedTitle
        : this.text.emptyTitle,
  );
  protected readonly emptyBody = computed(() =>
    this.filtered()
      ? this.text.emptyFilteredBody
      : this.archived()
        ? this.text.emptyArchivedBody
        : this.text.emptyBody,
  );
  protected readonly emptyActionLabel = computed(() =>
    this.filtered() || this.archived() ? null : this.text.emptyAction,
  );

  private readonly api = inject(Api);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });
  private readonly sort = computed(() =>
    parseSort(this.params().get(SORT_QUERY_KEY), this.columns),
  );
  private readonly panel = signal<ControlPanelState | null>(null);
  private readonly queries = new Subject<{ params: PatientsList$Params; key: string }>();
  private lastParams: PatientsList$Params | null = null;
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
          from(this.api.invoke(patientsList, params, silentErrors())).pipe(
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

    effect(() => {
      const state = this.panel();
      if (!state) return;
      const params = patientsListParams(state, this.sort(), this.archived());
      this.lastParams = params;
      this.filtered.set(
        !!(params.search || params.coverage_organism || (!this.archived() && params.status)),
      );
      this.queries.next({ params, key: JSON.stringify(params) });
    });
  }

  protected onState(state: ControlPanelState): void {
    this.view.set(state.view);
    this.panel.set(state);
  }

  /** « Réessayer » after a load error: same query again. */
  protected reload(): void {
    if (this.lastParams) {
      this.queries.next({ params: this.lastParams, key: `retry-${++this.retries}` });
    }
  }

  protected cardSubtitle(patient: Patient): string {
    return `${patient.file_number} · ${ageLabel(patient.age)} · ${formatPhone(patient.phone)}`;
  }

  protected cardTags(patient: Patient): KanbanTag[] {
    const tags: KanbanTag[] = [
      {
        label: coverageLabel(patient.coverage_organism),
        tone: coverageTone(patient.coverage_organism),
      },
    ];
    if (patient.is_ald) tags.push({ label: this.text.ald, tone: 'warning' });
    return tags;
  }

  protected cardStatus(patient: Patient): KanbanStatus {
    const status = PATIENT_STATUSES[patient.status];
    return { label: status.label, tone: status.tone === 'success' ? 'success' : 'neutral' };
  }
}
