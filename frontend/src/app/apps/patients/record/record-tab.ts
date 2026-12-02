import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';

import {
  Api,
  allergiesArchive,
  antecedentsArchive,
  patientsTimeline,
  patientsVitals,
  treatmentsArchive,
} from '../../../core/api';
import { ApiFnRequired } from '../../../core/api/api';
import { Allergy } from '../../../core/api/models/allergy';
import { AntecedentTypeEnum } from '../../../core/api/models/antecedent-type-enum';
import { CurrentTreatment } from '../../../core/api/models/current-treatment';
import { MedicalRecord } from '../../../core/api/models/medical-record';
import { TimelineEntry } from '../../../core/api/models/timeline-entry';
import { TimelineEntryKindEnum } from '../../../core/api/models/timeline-entry-kind-enum';
import { VersionRequest } from '../../../core/api/models/version-request';
import { VitalsSeries } from '../../../core/api/models/vitals-series';
import { asApiError } from '../../../core/http/api-error';
import { silentErrors } from '../../../core/http/http-context';
import { NotificationService } from '../../../core/notifications/notification.service';
import { fr } from '../../../i18n/fr';
import {
  DANGER_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../../ui/buttons/button-classes';
import { LineChart } from '../../../ui/charts/line-chart';
import { ModalDialog } from '../../../ui/dialog/modal-dialog';
import { INPUT_CLASS } from '../../../ui/forms/form-field';
import { formatDate, formatDateTime } from '../../../ui/format/format';
import { SKELETON_DELAY_MS } from '../../../ui/states/loading';
import { StatusBadge, StatusTone } from '../../../ui/status-badge/status-badge';
import { VitalTrend } from '../../../ui/vital-trend/vital-trend';
import {
  BP_THRESHOLDS,
  SYSTOLIC_ALERT,
  bpAbnormal,
  bpSeries,
  latestBp,
  singleSeries,
  systolicTrend,
} from './patient-record.model';
import {
  EntryEdit,
  EntryKind,
  RecordEntry,
  RecordEntryDialog,
  entryLabel,
} from './record-entry-dialog';

const ANTECEDENT_ORDER: readonly AntecedentTypeEnum[] = ['medical', 'surgical', 'family', 'habit'];
const TIMELINE_KINDS: readonly TimelineEntryKindEnum[] = ['consultation', 'document', 'vitals'];
const KIND_TONE: Readonly<Record<TimelineEntryKindEnum, StatusTone>> = {
  consultation: 'info',
  document: 'neutral',
  vitals: 'warning',
};
const ARCHIVE_CALLS: Readonly<
  Record<EntryKind, ApiFnRequired<{ id: string; body: VersionRequest }, RecordEntry>>
> = {
  antecedent: antecedentsArchive,
  allergy: allergiesArchive,
  treatment: treatmentsArchive,
};
const SMALL_BUTTON =
  'inline-flex h-8 items-center rounded-control px-2 text-13 font-medium text-primary ' +
  'hover:bg-primary-tint disabled:cursor-not-allowed disabled:opacity-60';
const SECTION_CLASS = 'flex flex-col gap-2 rounded-card bg-surface-muted px-4 py-3.5';

/**
 * « Dossier médical » tab of the patient form, doctor only (RG-30): antecedents by type
 * (EF-19), allergies (EF-20) and current treatments (EF-21) with add / edit / archive
 * (RG-26, RG-27), the blood-pressure trend (D-42), the vital-sign curves (EF-23) and the
 * chronology filterable by type (EF-22).
 */
@Component({
  selector: 'mc-record-tab',
  imports: [LineChart, ModalDialog, NgTemplateOutlet, RecordEntryDialog, StatusBadge, VitalTrend],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-6' },
  template: `
    @if (error()) {
      <div role="alert" class="flex flex-wrap items-center gap-3" data-testid="record-error">
        <p class="text-sm text-text">{{ text.loadError }}</p>
        <button type="button" [class]="secondaryClass" (click)="reload.emit()">
          {{ text.retry }}
        </button>
      </div>
    } @else if (!record()) {
      @if (showSkeleton()) {
        <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="record-skeleton">
          @for (block of [1, 2, 3]; track block) {
            <span class="block h-32 animate-pulse rounded-card bg-surface-muted"></span>
          }
        </div>
      }
    } @else {
      @if (!editable()) {
        <p class="text-13 text-text-muted" data-testid="record-read-only">{{ text.readOnly }}</p>
      }
      <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <section [class]="sectionClass" data-testid="antecedents">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-14 font-bold">{{ text.sections.antecedents }}</h3>
            @if (editable()) {
              <button
                type="button"
                [class]="smallButton"
                data-testid="add-antecedent"
                (click)="openAdd('antecedent')"
              >
                {{ text.add.antecedent }}
              </button>
            }
          </div>
          @for (group of antecedentGroups(); track group.type) {
            <h4 class="mt-1 text-12 font-semibold text-text-muted">{{ group.label }}</h4>
            <ul class="flex flex-col gap-1 text-14">
              @for (item of group.items; track item.id) {
                <li class="flex flex-wrap items-baseline gap-x-2" data-testid="antecedent">
                  <span class="min-w-0 flex-1"
                    >{{ item.label }}
                    @if (item.date) {
                      <span class="text-text-muted">({{ year(item.date) }})</span>
                    }
                    @if (item.remark) {
                      <span class="block text-13 text-text-muted">{{ item.remark }}</span>
                    }
                  </span>
                  @if (editable()) {
                    <ng-container
                      *ngTemplateOutlet="lineActions; context: { kind: 'antecedent', entry: item }"
                    />
                  }
                </li>
              }
            </ul>
          } @empty {
            <p class="text-13 text-text-muted">{{ text.empty.antecedents }}</p>
          }
        </section>

        <section [class]="sectionClass" data-testid="allergies">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-14 font-bold">{{ text.sections.allergies }}</h3>
            @if (editable()) {
              <button
                type="button"
                [class]="smallButton"
                data-testid="add-allergy"
                (click)="openAdd('allergy')"
              >
                {{ text.add.allergy }}
              </button>
            }
          </div>
          <ul class="flex flex-col gap-1.5 text-14">
            @for (item of allergies(); track item.id) {
              <li class="flex flex-wrap items-baseline gap-x-2" data-testid="allergy">
                <span class="min-w-0 flex-1">
                  <span class="font-semibold text-danger">{{ item.substance }}</span>
                  · {{ severityLabel(item) }} · {{ allergyType(item) }}
                  @if (item.dci_or_class) {
                    <span class="block text-13 text-text-muted">{{ item.dci_or_class }}</span>
                  }
                  @if (item.reaction) {
                    <span class="block text-13 text-text-muted">{{ item.reaction }}</span>
                  }
                </span>
                @if (editable()) {
                  <ng-container
                    *ngTemplateOutlet="lineActions; context: { kind: 'allergy', entry: item }"
                  />
                }
              </li>
            } @empty {
              <li class="text-13 text-text-muted">{{ text.empty.allergies }}</li>
            }
          </ul>
        </section>

        <section [class]="sectionClass" data-testid="treatments">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-14 font-bold">{{ text.sections.treatments }}</h3>
            @if (editable()) {
              <button
                type="button"
                [class]="smallButton"
                data-testid="add-treatment"
                (click)="openAdd('treatment')"
              >
                {{ text.add.treatment }}
              </button>
            }
          </div>
          <ul class="flex flex-col gap-1.5 text-14">
            @for (item of treatments(); track item.id) {
              <li class="flex flex-wrap items-baseline gap-x-2" data-testid="treatment">
                <span class="min-w-0 flex-1">
                  {{ item.medication }}
                  @if (item.dosage) {
                    · {{ item.dosage }}
                  }
                  <span class="block text-13 text-text-muted">{{ treatmentDates(item) }}</span>
                </span>
                @if (editable()) {
                  <ng-container
                    *ngTemplateOutlet="lineActions; context: { kind: 'treatment', entry: item }"
                  />
                }
              </li>
            } @empty {
              <li class="text-13 text-text-muted">{{ text.empty.treatments }}</li>
            }
          </ul>
        </section>

        @if (vitals(); as series) {
          <mc-vital-trend
            data-testid="bp-trend"
            [heading]="vitalsText.bpHeading"
            [seriesLabel]="vitalsText.bpSeriesLabel"
            unit="mmHg"
            [points]="systolic()"
            [display]="bpDisplay()"
            [threshold]="systolicAlert"
            [abnormal]="bpIsAbnormal()"
          />
        }
      </div>

      <section class="flex flex-col gap-3" data-testid="vitals-curves">
        <h3 class="text-15 font-bold">{{ text.sections.vitals }}</h3>
        @if (vitalsError()) {
          <div role="alert" class="flex flex-wrap items-center gap-3" data-testid="vitals-error">
            <p class="text-sm text-text">{{ vitalsText.loadError }}</p>
            <button type="button" [class]="secondaryClass" (click)="loadVitals()">
              {{ text.retry }}
            </button>
          </div>
        } @else if (vitals(); as series) {
          <div class="grid gap-4 md:grid-cols-2">
            <mc-line-chart
              [heading]="vitalsText.bp"
              unit="mmHg"
              [series]="bpChart()"
              [thresholds]="bpThresholds"
            />
            <mc-line-chart [heading]="vitalsText.weight" unit="kg" [series]="weightChart()" />
            <mc-line-chart [heading]="vitalsText.bmi" unit="kg/m²" [series]="bmiChart()" />
            <mc-line-chart [heading]="vitalsText.glycemia" unit="g/L" [series]="glycemiaChart()" />
          </div>
        } @else if (showSkeleton()) {
          <span class="block h-48 animate-pulse rounded-card bg-surface-muted"></span>
        }
      </section>

      <section class="flex flex-col gap-3" data-testid="timeline">
        <div class="flex flex-wrap items-end justify-between gap-3">
          <h3 class="text-15 font-bold">{{ text.sections.timeline }}</h3>
          <label class="flex items-center gap-2 text-sm">
            <span class="font-medium">{{ timelineText.filterLabel }}</span>
            <select
              data-testid="timeline-filter"
              [class]="selectClass"
              [value]="kind() ?? ''"
              (change)="setKind($any($event.target).value)"
            >
              <option value="">{{ timelineText.all }}</option>
              @for (kind of timelineKinds; track kind) {
                <option [value]="kind">{{ timelineText.kinds[kind] }}</option>
              }
            </select>
          </label>
        </div>
        @if (timelineError()) {
          <div role="alert" class="flex flex-wrap items-center gap-3" data-testid="timeline-error">
            <p class="text-sm text-text">{{ timelineText.loadError }}</p>
            <button type="button" [class]="secondaryClass" (click)="loadTimeline(false)">
              {{ text.retry }}
            </button>
          </div>
        } @else {
          <ol class="flex flex-col" data-testid="timeline-entries">
            @for (entry of timeline(); track entry.id) {
              <li class="flex gap-3" data-testid="timeline-entry" [attr.data-kind]="entry.kind">
                <span class="flex flex-col items-center" aria-hidden="true">
                  <span class="mt-1.5 size-2.5 rounded-full bg-primary"></span>
                  <span class="my-1 w-0.5 flex-1 bg-border"></span>
                </span>
                <div class="flex min-w-0 flex-col gap-0.5 pb-4 text-14">
                  <p class="flex flex-wrap items-center gap-2">
                    <mc-status-badge
                      [label]="timelineText.kind[entry.kind]"
                      [tone]="kindTone[entry.kind]"
                    />
                    <span class="font-semibold">{{ entry.title }}</span>
                    <span class="text-13 text-text-muted tabular-nums">{{
                      dateTime(entry.date)
                    }}</span>
                  </p>
                  @if (entry.detail) {
                    <p class="text-13 text-text-muted">{{ entry.detail }}</p>
                  }
                </div>
              </li>
            } @empty {
              @if (!timelineLoading()) {
                <li class="text-13 text-text-muted" data-testid="timeline-empty">
                  {{ kind() ? timelineText.emptyFiltered : timelineText.empty }}
                </li>
              }
            }
          </ol>
          @if (timelineLoading() && showSkeleton()) {
            <span class="block h-16 animate-pulse rounded-card bg-surface-muted"></span>
          }
          @if (timelineNext() && !timelineLoading()) {
            <button
              type="button"
              class="self-start"
              [class]="secondaryClass"
              data-testid="timeline-more"
              (click)="loadTimeline(true)"
            >
              {{ timelineText.more }}
            </button>
          }
        }
      </section>
    }

    <ng-template #lineActions let-kind="kind" let-entry="entry">
      <span class="flex shrink-0 gap-1">
        <button
          type="button"
          [class]="smallButton"
          data-testid="entry-edit"
          [attr.aria-label]="text.editNamed(label(kind, entry))"
          (click)="openEdit(kind, entry)"
        >
          {{ text.edit }}
        </button>
        <button
          type="button"
          [class]="smallButton"
          data-testid="entry-archive"
          [attr.aria-label]="text.archiveNamed(label(kind, entry))"
          (click)="askArchive(kind, entry)"
        >
          {{ text.archive }}
        </button>
      </span>
    </ng-template>

    <mc-record-entry-dialog
      [patientId]="patientId()"
      [edit]="editing()"
      (closed)="onDialogClosed($event)"
      (stale)="reload.emit()"
    />

    <mc-modal-dialog
      [open]="archiving() !== null"
      [heading]="archiveHeading()"
      dialogRole="alertdialog"
      [dismissible]="!archivePending()"
      (dismissed)="cancelArchive()"
    >
      <p body data-testid="archive-body">{{ archiveBody() }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          cdkFocusInitial
          [class]="secondaryClass"
          [disabled]="archivePending()"
          (click)="cancelArchive()"
        >
          {{ text.cancel }}
        </button>
        <button
          type="button"
          data-testid="archive-confirm"
          [class]="dangerClass"
          [disabled]="archivePending()"
          (click)="confirmArchive()"
        >
          @if (archivePending()) {
            <span [class]="spinnerClass" aria-hidden="true"></span>{{ text.pending }}
          } @else {
            {{ text.confirmArchive.confirm }}
          }
        </button>
      </div>
    </mc-modal-dialog>
  `,
})
export class RecordTab {
  readonly patientId = input.required<string>();
  /** Medical record (antecedents, allergies, treatments), loaded by the page. */
  readonly record = input<MedicalRecord | null>(null);
  readonly error = input(false);
  /** Active file: lines can be added, edited and archived (EF-16, EF-17: read only otherwise). */
  readonly editable = input(false);
  /** The record must be reloaded (retry, 409 stale version). */
  readonly reload = output();
  /** A line was saved or archived: the page updates its copy (no reload, no new audit). */
  readonly entryChanged = output<{ kind: EntryKind; entry: RecordEntry }>();

  protected readonly text = fr.pages.patients.record;
  protected readonly vitalsText = this.text.vitals;
  protected readonly timelineText = this.text.timeline;
  protected readonly timelineKinds = TIMELINE_KINDS;
  protected readonly kindTone = KIND_TONE;
  protected readonly sectionClass = SECTION_CLASS;
  protected readonly smallButton = SMALL_BUTTON;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly selectClass = INPUT_CLASS.replace('w-full', 'w-auto');
  protected readonly systolicAlert = SYSTOLIC_ALERT;
  protected readonly bpThresholds = BP_THRESHOLDS;
  protected readonly dateTime = formatDateTime;

  private readonly api = inject(Api);
  private readonly notifications = inject(NotificationService);

  protected readonly showSkeleton = signal(false);

  protected readonly antecedentGroups = computed(() => {
    const record = this.record();
    if (!record) return [];
    return ANTECEDENT_ORDER.map((type) => ({
      type,
      label: this.text.antecedentTypes[type],
      items: record.antecedents[type].filter((item) => !item.is_archived),
    })).filter((group) => group.items.length > 0);
  });
  protected readonly allergies = computed(() =>
    (this.record()?.allergies ?? []).filter((item) => !item.is_archived),
  );
  protected readonly treatments = computed(() =>
    (this.record()?.treatments ?? []).filter((item) => !item.is_archived),
  );

  // --- Vitals (EF-23) ---
  protected readonly vitals = signal<VitalsSeries | null>(null);
  protected readonly vitalsError = signal(false);
  protected readonly systolic = computed(() => systolicTrend(this.vitals()?.blood_pressure ?? []));
  private readonly lastBp = computed(() => latestBp(this.vitals()?.blood_pressure ?? []));
  protected readonly bpDisplay = computed(() => {
    const bp = this.lastBp();
    return bp ? `${bp.systolic}/${bp.diastolic}` : null;
  });
  protected readonly bpIsAbnormal = computed(() => {
    const bp = this.lastBp();
    return bp !== null && bpAbnormal(bp);
  });
  protected readonly bpChart = computed(() => bpSeries(this.vitals()?.blood_pressure ?? []));
  protected readonly weightChart = computed(() =>
    singleSeries(this.vitalsText.weight, this.vitals()?.weight ?? []),
  );
  protected readonly bmiChart = computed(() =>
    singleSeries(this.vitalsText.bmi, this.vitals()?.bmi ?? []),
  );
  protected readonly glycemiaChart = computed(() =>
    singleSeries(this.vitalsText.glycemia, this.vitals()?.glycemia ?? []),
  );

  // --- Chronology (EF-22) ---
  protected readonly kind = signal<TimelineEntryKindEnum | null>(null);
  protected readonly timeline = signal<readonly TimelineEntry[]>([]);
  protected readonly timelineLoading = signal(false);
  protected readonly timelineError = signal(false);
  protected readonly timelineNext = signal(false);
  private timelinePage = 0;
  private timelineToken = 0;

  // --- Edit / archive ---
  protected readonly editing = signal<EntryEdit | null>(null);
  protected readonly archiving = signal<{ kind: EntryKind; entry: RecordEntry } | null>(null);
  protected readonly archivePending = signal(false);
  protected readonly archiveHeading = computed(() => {
    const target = this.archiving();
    return target ? this.text.confirmArchive.heading(entryLabel(target.kind, target.entry)) : '';
  });
  protected readonly archiveBody = computed(() => {
    const target = this.archiving();
    return target ? this.text.confirmArchive.body(entryLabel(target.kind, target.entry)) : '';
  });

  constructor() {
    effect((onCleanup) => {
      const waiting = !this.record() && !this.error();
      if (!waiting && !this.timelineLoading()) {
        this.showSkeleton.set(false);
        return;
      }
      const timer = setTimeout(() => this.showSkeleton.set(true), SKELETON_DELAY_MS);
      onCleanup(() => clearTimeout(timer));
    });
    effect(() => {
      this.patientId();
      untracked(() => {
        void this.loadVitals();
        void this.loadTimeline(false);
      });
    });
  }

  protected year(date: string): string {
    return date.slice(0, 4);
  }

  protected severityLabel(allergy: Allergy): string {
    return this.text.severityShort[allergy.severity];
  }

  protected allergyType(allergy: Allergy): string {
    return this.text.allergyTypes[allergy.type].toLocaleLowerCase('fr');
  }

  protected treatmentDates(treatment: CurrentTreatment): string {
    const since = this.text.since(formatDate(treatment.start_date));
    return treatment.end_date
      ? `${since} ${this.text.until(formatDate(treatment.end_date))}`
      : since;
  }

  protected label(kind: EntryKind, entry: RecordEntry): string {
    return entryLabel(kind, entry);
  }

  async loadVitals(): Promise<void> {
    this.vitalsError.set(false);
    try {
      const series = await this.api.invoke(
        patientsVitals,
        { patient_id: this.patientId() },
        silentErrors(),
      );
      this.vitals.set(series);
    } catch (error: unknown) {
      if (asApiError(error).status !== 401) this.vitalsError.set(true);
    }
  }

  protected setKind(value: string): void {
    const kind = TIMELINE_KINDS.find((candidate) => candidate === value) ?? null;
    this.kind.set(kind);
    void this.loadTimeline(false);
  }

  /** First page, or the next one (`more`). Answers of an older filter are ignored. */
  async loadTimeline(more: boolean): Promise<void> {
    const token = ++this.timelineToken;
    const page = more ? this.timelinePage + 1 : 1;
    const kind = this.kind();
    this.timelineLoading.set(true);
    this.timelineError.set(false);
    if (!more) this.timeline.set([]);
    try {
      const answer = await this.api.invoke(
        patientsTimeline,
        kind
          ? { patient_id: this.patientId(), page, type: kind }
          : { patient_id: this.patientId(), page },
        silentErrors(),
      );
      if (token !== this.timelineToken) return;
      this.timelinePage = page;
      this.timeline.update((entries) => (more ? [...entries, ...answer.results] : answer.results));
      this.timelineNext.set(!!answer.next);
    } catch (error: unknown) {
      if (token === this.timelineToken && asApiError(error).status !== 401) {
        this.timelineError.set(true);
      }
    } finally {
      if (token === this.timelineToken) this.timelineLoading.set(false);
    }
  }

  protected openAdd(kind: EntryKind): void {
    this.editing.set({ kind, entry: null });
  }

  protected openEdit(kind: EntryKind, entry: RecordEntry): void {
    this.editing.set({ kind, entry });
  }

  protected onDialogClosed(saved: RecordEntry | null): void {
    const edit = this.editing();
    this.editing.set(null);
    if (saved && edit) this.entryChanged.emit({ kind: edit.kind, entry: saved });
  }

  protected askArchive(kind: EntryKind, entry: RecordEntry): void {
    this.archiving.set({ kind, entry });
  }

  protected cancelArchive(): void {
    if (!this.archivePending()) this.archiving.set(null);
  }

  /** Archive, never delete (RG-27), version-checked (RG-26). */
  protected async confirmArchive(): Promise<void> {
    const target = this.archiving();
    if (!target || this.archivePending()) return;
    this.archivePending.set(true);
    const label = entryLabel(target.kind, target.entry);
    try {
      const archived = await this.api.invoke(
        ARCHIVE_CALLS[target.kind],
        { id: target.entry.id, body: { version: target.entry.version ?? 0 } },
        silentErrors(),
      );
      this.notifications.success(this.text.archived(label));
      this.entryChanged.emit({ kind: target.kind, entry: archived });
    } catch (error: unknown) {
      const apiError = asApiError(error);
      if (apiError.status !== 401) this.notifications.error(apiError.message);
      if (apiError.status === 409) this.reload.emit();
    } finally {
      this.archivePending.set(false);
      this.archiving.set(null);
    }
  }
}
