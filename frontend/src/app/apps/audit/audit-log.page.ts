import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { LucideDownload } from '@lucide/angular';
import { Subject, catchError, distinctUntilChanged, from, of, switchMap, tap } from 'rxjs';

import { Api, auditEventsExport, auditEventsList, auditFacets } from '../../core/api';
import { AuditEventsList$Params } from '../../core/api/fn/audit/audit-events-list';
import { AuditEvent } from '../../core/api/models/audit-event';
import { AuditFacets } from '../../core/api/models/audit-facets';
import { asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import {
  LINK_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../ui/buttons/button-classes';
import { ControlPanel, Crumb } from '../../ui/control-panel/control-panel';
import { ControlPanelState } from '../../ui/control-panel/control-panel.state';
import {
  FormField,
  INPUT_CLASS,
  controlError,
  describedBy,
  focusFirstInvalid,
} from '../../ui/forms/form-field';
import { ListView } from '../../ui/list-view/list-view';
import { saveBlob } from '../patients/record/patient-record.model';
import { todayIso } from '../patients/patients.model';
import {
  AUDIT_ACTIONS,
  AUDIT_PANEL_FILTERS,
  AUDIT_URL,
  AuditFilters,
  NO_FILTERS,
  auditColumns,
  auditListParams,
  auditRowLabel,
  exportFileName,
  filtersFromUrl,
  filtersToUrl,
  hasFilters,
  periodValidator,
  resourceLabelMap,
} from './audit.model';

const text = fr.pages.audit;
/** UTF-8 byte order mark: accents open correctly in spreadsheet software. */
const BOM = String.fromCharCode(0xfeff);

interface PageData {
  readonly rows: readonly AuditEvent[];
  readonly count: number;
}

/**
 * Audit log (EF-59, US-13), read only (EF-58): newest first, 25 per page; filters by user,
 * action, resource type and period (form, kept in the URL), by result and resource id
 * (control panel); CSV export of the same filters, itself audited by the API (EF-57).
 * Responsable and Administrateur only (`audit.view`, the app guard and the API).
 */
@Component({
  selector: 'mc-audit-log-page',
  imports: [ControlPanel, FormField, ListView, LucideDownload, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col' },
  template: `
    <mc-control-panel
      [breadcrumb]="breadcrumb"
      [subtitle]="subtitle()"
      [searchLabel]="text.searchLabel"
      [searchPlaceholder]="text.searchPlaceholder"
      [filters]="panelFilters"
      [singleSearch]="true"
      [total]="total()"
      favoritesKey="audit"
      (stateChange)="panel.set($event)"
    />
    <div class="flex flex-col gap-3 px-5 pb-6">
      <form
        novalidate
        class="flex flex-wrap items-end gap-3"
        data-testid="audit-filters"
        [attr.aria-label]="text.filters"
        [formGroup]="form"
        (submit)="$event.preventDefault(); apply()"
      >
        <mc-form-field fieldId="audit-actor" [label]="text.actor">
          <select
            id="audit-actor"
            data-testid="filter-actor"
            formControlName="actor"
            [class]="inputClass + ' w-60'"
          >
            <option value="">{{ text.allActors }}</option>
            @for (actor of facets()?.actors ?? []; track actor.id) {
              <option [value]="actor.id">
                {{ actor.is_active ? actor.name : text.inactiveActor(actor.name) }}
              </option>
            }
          </select>
        </mc-form-field>
        <mc-form-field fieldId="audit-action" [label]="text.action">
          <select
            id="audit-action"
            data-testid="filter-action"
            formControlName="action"
            [class]="inputClass + ' w-64'"
          >
            <option value="">{{ text.allActions }}</option>
            @for (action of actions; track action) {
              <option [value]="action">{{ text.actions[action] }}</option>
            }
          </select>
        </mc-form-field>
        <mc-form-field fieldId="audit-resource" [label]="text.resource">
          <select
            id="audit-resource"
            data-testid="filter-resource"
            formControlName="resource"
            [class]="inputClass + ' w-56'"
          >
            <option value="">{{ text.allResources }}</option>
            @for (resource of facets()?.resource_types ?? []; track resource.value) {
              <option [value]="resource.value">{{ resource.label }}</option>
            }
          </select>
        </mc-form-field>
        <mc-form-field fieldId="audit-start" [label]="text.start">
          <input
            id="audit-start"
            type="date"
            data-testid="filter-start"
            formControlName="start"
            [class]="inputClass + ' w-44'"
          />
        </mc-form-field>
        <mc-form-field fieldId="audit-end" [label]="text.end" [error]="endError()">
          <input
            id="audit-end"
            type="date"
            data-testid="filter-end"
            formControlName="end"
            [class]="inputClass + ' w-44'"
            [attr.aria-invalid]="!!endError()"
            [attr.aria-describedby]="describedBy('audit-end', false, endError())"
          />
        </mc-form-field>
        <button type="submit" data-testid="filter-apply" [class]="secondaryClass">
          {{ text.apply }}
        </button>
        @if (filtered()) {
          <button type="button" data-testid="filter-clear" [class]="linkClass" (click)="clear()">
            {{ text.clear }}
          </button>
        }
        <button
          type="button"
          data-testid="audit-export"
          [class]="primaryClass + ' ms-auto'"
          [disabled]="exporting()"
          (click)="export()"
        >
          @if (exporting()) {
            <span [class]="spinnerClass" aria-hidden="true"></span>
            {{ text.exporting }}
          } @else {
            <svg lucideDownload [size]="16" aria-hidden="true"></svg>
            {{ text.export }}
          }
        </button>
      </form>
      @if (facetsFailed()) {
        <p role="alert" class="text-sm font-medium text-danger" data-testid="facets-error">
          {{ text.facetsError }}
        </p>
      }
      <p class="text-13 text-text-muted" data-testid="audit-read-only">{{ text.readOnly }}</p>
      <mc-list-view
        [caption]="text.caption"
        [columns]="columns()"
        [rows]="data()?.rows ?? []"
        [rowId]="rowId"
        [rowLabel]="rowLabel"
        [loading]="loading()"
        [error]="error()"
        [errorTitle]="text.loadError"
        [emptyTitle]="anyFilter() ? text.emptyFilteredTitle : text.emptyTitle"
        [emptyBody]="anyFilter() ? text.emptyFilteredBody : text.emptyBody"
        (retry)="reload()"
      />
    </div>
  `,
})
export class AuditLogPage {
  protected readonly text = text;
  protected readonly actions = AUDIT_ACTIONS;
  protected readonly panelFilters = AUDIT_PANEL_FILTERS;
  protected readonly breadcrumb: readonly Crumb[] = [{ label: fr.apps.audit }];
  protected readonly inputClass = INPUT_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly linkClass = LINK_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly rowId = (event: AuditEvent): string => String(event.id);
  protected readonly rowLabel = auditRowLabel;

  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });

  protected readonly form = new FormGroup(
    {
      actor: new FormControl('', { nonNullable: true }),
      action: new FormControl('', { nonNullable: true }),
      resource: new FormControl('', { nonNullable: true }),
      start: new FormControl('', { nonNullable: true }),
      end: new FormControl('', { nonNullable: true }),
    },
    { validators: periodValidator },
  );

  protected readonly panel = signal<ControlPanelState | null>(null);
  protected readonly data = signal<PageData | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  protected readonly exporting = signal(false);
  protected readonly facets = signal<AuditFacets | null>(null);
  protected readonly facetsFailed = signal(false);
  private readonly endErrorText = signal<string | null>(null);

  protected readonly filters = computed<AuditFilters>(() => filtersFromUrl(this.params()));
  protected readonly filtered = computed(() => hasFilters(this.filters()));
  protected readonly anyFilter = computed(() => {
    const state = this.panel();
    return this.filtered() || !!state?.filters.length || !!state?.search.length;
  });
  protected readonly columns = computed(() =>
    auditColumns(resourceLabelMap(this.facets()?.resource_types ?? [])),
  );
  protected readonly total = computed(() => this.data()?.count ?? null);
  protected readonly subtitle = computed(() => {
    const total = this.total();
    return total === null ? null : text.count(total);
  });
  protected readonly endError = this.endErrorText.asReadonly();

  private readonly queries = new Subject<{ params: AuditEventsList$Params; key: string }>();
  private lastParams: AuditEventsList$Params | null = null;
  private retries = 0;

  constructor() {
    const destroyRef = inject(DestroyRef);
    this.queries
      .pipe(
        distinctUntilChanged((a, b) => a.key === b.key),
        tap(() => {
          this.loading.set(true);
          this.error.set(false);
        }),
        switchMap(({ params }) =>
          from(this.api.invoke(auditEventsList, params, silentErrors())).pipe(
            catchError(() => of(null)),
          ),
        ),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe((page) => {
        this.loading.set(false);
        this.error.set(page === null);
        this.data.set(page ? { rows: page.results, count: page.count } : null);
      });

    // The form shows the filters of the URL (after « Appliquer », « Effacer », back/forward).
    effect(() => {
      const filters = this.filters();
      untracked(() => this.resetForm(filters));
    });
    effect(() => {
      const state = this.panel();
      const filters = this.filters();
      if (!state) return;
      const params = auditListParams(state, filters);
      this.lastParams = params;
      this.queries.next({ params, key: JSON.stringify(params) });
    });

    this.form.valueChanges.pipe(takeUntilDestroyed(destroyRef)).subscribe(() => {
      this.endErrorText.set(this.form.controls.end.touched ? this.formEndError() : null);
    });

    void this.loadFacets();
  }

  private formEndError(): string | null {
    return controlError(this.form.controls.end);
  }

  private resetForm(filters: AuditFilters): void {
    this.form.reset(
      {
        actor: filters.actor ?? '',
        action: filters.action ?? '',
        resource: filters.resource ?? '',
        start: filters.start ?? '',
        end: filters.end ?? '',
      },
      { emitEvent: false },
    );
    this.endErrorText.set(null);
  }

  private async loadFacets(): Promise<void> {
    try {
      this.facets.set(await this.api.invoke(auditFacets, undefined, silentErrors()));
    } catch (error: unknown) {
      if (asApiError(error).status !== 401) this.facetsFailed.set(true);
    }
  }

  private formFilters(): AuditFilters {
    const value = this.form.getRawValue();
    return {
      actor: value.actor || null,
      action: (value.action || null) as AuditFilters['action'],
      resource: value.resource || null,
      start: value.start || null,
      end: value.end || null,
    };
  }

  protected apply(): void {
    this.form.updateValueAndValidity();
    this.form.markAllAsTouched();
    if (this.form.invalid) {
      this.endErrorText.set(this.formEndError());
      focusFirstInvalid(this.host.nativeElement, this.injector);
      return;
    }
    void this.router.navigate([AUDIT_URL], {
      queryParams: filtersToUrl(this.formFilters()),
      queryParamsHandling: 'merge',
    });
  }

  protected clear(): void {
    void this.router.navigate([AUDIT_URL], {
      queryParams: filtersToUrl(NO_FILTERS),
      queryParamsHandling: 'merge',
    });
  }

  /** « Réessayer » after a load error: same query again. */
  protected reload(): void {
    if (this.lastParams) {
      this.queries.next({ params: this.lastParams, key: `retry-${++this.retries}` });
    }
  }

  protected async export(): Promise<void> {
    const state = this.panel();
    if (!state || this.exporting()) return;
    this.exporting.set(true);
    const params = auditListParams(state, this.filters());
    delete params.page;
    try {
      const response = await this.api.invoke$Response(auditEventsExport, params, silentErrors());
      const name = exportFileName(
        response.headers.get('Content-Disposition'),
        todayIso().replaceAll('-', ''),
      );
      const raw = response.body ?? '';
      const body = raw.startsWith(BOM) ? raw.slice(1) : raw;
      saveBlob(new Blob([BOM + body], { type: 'text/csv;charset=utf-8' }), name);
      this.notifications.success(text.exported(name));
    } catch (error: unknown) {
      if (asApiError(error).status !== 401) this.notifications.error(text.exportError);
    } finally {
      this.exporting.set(false);
    }
  }
}
