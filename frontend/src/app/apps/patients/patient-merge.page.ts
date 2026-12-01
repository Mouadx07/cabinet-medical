import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';

import { Api, patientsList, patientsMerge, patientsRetrieve } from '../../core/api';
import { Patient } from '../../core/api/models/patient';
import { asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import {
  DANGER_BUTTON_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../ui/buttons/button-classes';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import { FormField, INPUT_CLASS, describedBy } from '../../ui/forms/form-field';
import { EMPTY_VALUE, formatDate, formatPhone } from '../../ui/format/format';
import { HasUnsavedChanges } from '../../ui/form-view/unsaved-changes.guard';
import { ageLabel, coverageLabel, patientName, patientUrl, sexLabel } from './patients.model';

type Slot = 0 | 1;

interface Row {
  readonly key: string;
  readonly label: string;
  readonly value: (patient: Patient) => string;
}

const labels = fr.pages.patients.fields;

/** What the two files are compared on (EF-16: the user checks it is the same person). */
const ROWS: readonly Row[] = [
  {
    key: 'birth_date',
    label: labels.birth_date,
    value: (p) => `${formatDate(p.birth_date)} · ${ageLabel(p.age)}`,
  },
  { key: 'sex', label: labels.sex, value: (p) => sexLabel(p.sex) },
  { key: 'cin', label: labels.cin, value: (p) => p.cin || EMPTY_VALUE },
  { key: 'phone', label: labels.phone, value: (p) => formatPhone(p.phone) },
  { key: 'email', label: labels.email, value: (p) => p.email || EMPTY_VALUE },
  { key: 'city', label: labels.city, value: (p) => p.city || EMPTY_VALUE },
  {
    key: 'coverage',
    label: labels.coverage_organism,
    value: (p) => coverageLabel(p.coverage_organism),
  },
];

/** Search state of one slot. */
interface SlotSearch {
  readonly pending: boolean;
  readonly error: boolean;
  readonly results: readonly Patient[] | null;
}

const IDLE: SlotSearch = { pending: false, error: false, results: null };

/**
 * Merge of two duplicate files (EF-16): pick both files (active files found by the patient
 * search), compare them side by side, choose the file to keep, then confirm explicitly in a
 * dialog naming both files. Appointments, consultations, documents and invoices move to the
 * kept file in one transaction on the server; the other file stays, read only, « Fusionné ».
 * Both versions are sent (RG-26). `?keep=<id>` preselects the file opened from its form.
 */
@Component({
  selector: 'mc-patient-merge-page',
  imports: [FormField, ModalDialog, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col gap-4 px-5 py-5' },
  template: `
    <div class="flex flex-col gap-1">
      <h1 class="font-display text-24 font-extrabold tracking-tight">{{ text.title }}</h1>
      <p class="max-w-[760px] text-13 text-text-muted">{{ text.intro }}</p>
    </div>

    <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
      @for (slot of slots; track slot) {
        <section
          class="flex flex-col gap-3 rounded-panel border border-border bg-surface px-5 py-4"
          [attr.aria-labelledby]="'merge-slot-' + slot"
          [attr.data-testid]="'merge-slot-' + slot"
        >
          <h2 [id]="'merge-slot-' + slot" class="text-15 font-bold">{{ slotTitle(slot) }}</h2>
          @if (chosen()[slot]; as patient) {
            <div class="flex flex-col gap-1">
              <p class="font-semibold text-text" data-testid="merge-chosen">
                {{ name(patient) }}
                <span class="font-normal tabular-nums text-text-muted">{{
                  patient.file_number
                }}</span>
              </p>
              <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-13">
                @for (row of rows; track row.key) {
                  <dt class="text-text-muted">{{ row.label }}</dt>
                  <dd class="flex flex-wrap items-center gap-2 text-text">
                    {{ row.value(patient) }}
                    @if (differs(row)) {
                      <span
                        class="rounded-pill bg-warning-tint px-2 py-0.5 text-12 font-semibold text-warning"
                        >{{ text.differs }}</span
                      >
                    }
                  </dd>
                }
              </dl>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-3">
              @if (bothChosen()) {
                <label class="flex items-center gap-2 text-sm font-medium text-text">
                  <input
                    type="radio"
                    name="merge-keep"
                    class="size-4 accent-primary"
                    [attr.data-testid]="'merge-keep-' + slot"
                    [checked]="keptSlot() === slot"
                    (change)="keptSlot.set(slot)"
                  />
                  {{ text.keepThis(patient.file_number) }}
                </label>
              }
              <button
                type="button"
                [attr.data-testid]="'merge-change-' + slot"
                [class]="secondaryClass"
                [disabled]="pending()"
                (click)="clear(slot)"
              >
                {{ text.change }}
              </button>
            </div>
          } @else {
            <form novalidate class="flex flex-col gap-3" (submit)="search($event, slot)">
              <mc-form-field
                [fieldId]="'merge-search-' + slot"
                [label]="text.searchLabel(slotTitle(slot))"
              >
                <div class="flex gap-2">
                  <input
                    [id]="'merge-search-' + slot"
                    type="search"
                    autocomplete="off"
                    [attr.data-testid]="'merge-search-' + slot"
                    [placeholder]="text.searchPlaceholder"
                    [class]="inputClass"
                    [formControl]="terms[slot]"
                  />
                  <button
                    type="submit"
                    [attr.data-testid]="'merge-search-submit-' + slot"
                    [class]="secondaryClass"
                    [disabled]="searches()[slot].pending"
                  >
                    @if (searches()[slot].pending) {
                      <span [class]="spinnerClass" aria-hidden="true"></span>{{ text.searching }}
                    } @else {
                      {{ text.search }}
                    }
                  </button>
                </div>
              </mc-form-field>
            </form>
            <div aria-live="polite">
              @if (searches()[slot].error) {
                <p class="text-13 text-danger" role="alert">{{ text.searchError }}</p>
              } @else if (searches()[slot].results; as results) {
                @if (results.length === 0) {
                  <p class="text-13 text-text-muted" data-testid="merge-no-result">
                    {{ text.noResult }}
                  </p>
                } @else {
                  <ul class="flex flex-col gap-2">
                    @for (result of results; track result.id) {
                      <li>
                        <button
                          type="button"
                          data-testid="merge-result"
                          class="flex w-full flex-col rounded-control border border-border px-3 py-2 text-left hover:bg-bg"
                          [attr.aria-label]="text.choose(name(result), result.file_number)"
                          (click)="choose(slot, result)"
                        >
                          <span class="text-sm font-semibold text-text"
                            >{{ name(result) }}
                            <span class="font-normal tabular-nums text-text-muted">{{
                              result.file_number
                            }}</span></span
                          >
                          <span class="text-12 text-text-muted"
                            >{{ born(result) }} · {{ phone(result.phone) }}</span
                          >
                        </button>
                      </li>
                    }
                  </ul>
                }
              }
            </div>
          }
        </section>
      }
    </div>

    @if (bothChosen()) {
      <div class="flex justify-end">
        <button
          type="button"
          data-testid="merge-submit"
          [class]="primaryClass"
          [disabled]="pending()"
          (click)="confirmOpen.set(true)"
        >
          {{ text.submit }}
        </button>
      </div>
    }

    <mc-modal-dialog
      [open]="confirmOpen()"
      [heading]="text.confirmHeading"
      dialogRole="alertdialog"
      [dismissible]="!pending()"
      (dismissed)="closeConfirm()"
    >
      <p body data-testid="merge-confirm-body">{{ confirmBody() }}</p>
      <form novalidate class="flex flex-col gap-4" (submit)="merge($event)">
        <div>
          <label class="flex items-center gap-2 text-sm text-text">
            <input
              id="merge-confirm-check"
              type="checkbox"
              data-testid="merge-confirm-check"
              class="size-4 accent-primary"
              [formControl]="confirmed"
              [attr.aria-invalid]="!!confirmError()"
              [attr.aria-describedby]="describedBy('merge-confirm-check', false, confirmError())"
            />
            {{ text.confirmCheck }}
          </label>
          @if (confirmError(); as message) {
            <p id="merge-confirm-check-error" class="mt-1 text-xs font-medium text-danger">
              {{ message }}
            </p>
          }
        </div>
        <div class="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            cdkFocusInitial
            data-testid="merge-cancel"
            [class]="secondaryClass"
            [disabled]="pending()"
            (click)="closeConfirm()"
          >
            {{ cancelLabel }}
          </button>
          <button
            type="submit"
            data-testid="merge-confirm"
            [class]="dangerClass"
            [disabled]="pending()"
          >
            @if (pending()) {
              <span [class]="spinnerClass" aria-hidden="true"></span>{{ pendingLabel }}
            } @else {
              {{ text.submit }}
            }
          </button>
        </div>
      </form>
    </mc-modal-dialog>

    <mc-modal-dialog
      [open]="leaveOpen()"
      [heading]="text.leaveHeading"
      dialogRole="alertdialog"
      [dismissible]="true"
      (dismissed)="answerLeave(false)"
    >
      <p body>{{ text.leaveBody }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          cdkFocusInitial
          data-testid="merge-leave-stay"
          [class]="secondaryClass"
          (click)="answerLeave(false)"
        >
          {{ text.stay }}
        </button>
        <button
          type="button"
          data-testid="merge-leave-confirm"
          [class]="dangerClass"
          (click)="answerLeave(true)"
        >
          {{ text.leaveConfirm }}
        </button>
      </div>
    </mc-modal-dialog>
  `,
})
export class PatientMergePage implements HasUnsavedChanges {
  /** Query parameter `keep` (withComponentInputBinding): file preselected as the first one. */
  readonly keep = input<string | undefined>(undefined);

  protected readonly text = fr.pages.patients.merge;
  protected readonly cancelLabel = fr.pages.patients.cancel;
  protected readonly pendingLabel = fr.pages.patients.pending;
  protected readonly slots: readonly Slot[] = [0, 1];
  protected readonly rows = ROWS;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly name = patientName;
  protected readonly phone = formatPhone;
  protected readonly terms: readonly [FormControl<string>, FormControl<string>] = [
    new FormControl('', { nonNullable: true }),
    new FormControl('', { nonNullable: true }),
  ];
  protected readonly confirmed = new FormControl(false, { nonNullable: true });

  protected readonly chosen = signal<readonly [Patient | null, Patient | null]>([null, null]);
  protected readonly searches = signal<readonly [SlotSearch, SlotSearch]>([IDLE, IDLE]);
  /** Slot of the file to keep. */
  protected readonly keptSlot = signal<Slot>(0);
  protected readonly confirmOpen = signal(false);
  protected readonly pending = signal(false);
  protected readonly leaveOpen = signal(false);
  private readonly confirmTouched = signal(false);
  private readonly confirmValue = signal(false);
  private leaveAnswer: ((leave: boolean) => void) | null = null;
  private done = false;

  protected readonly bothChosen = computed(() => {
    const [first, second] = this.chosen();
    return !!first && !!second;
  });
  private readonly pair = computed(() => {
    const files = this.chosen();
    const kept = files[this.keptSlot()];
    const source = files[this.keptSlot() === 0 ? 1 : 0];
    return kept && source ? { kept, source } : null;
  });
  protected readonly confirmBody = computed(() => {
    const pair = this.pair();
    return pair ? this.text.confirmBody(this.label(pair.source), this.label(pair.kept)) : '';
  });
  protected readonly confirmError = computed(() =>
    this.confirmTouched() && !this.confirmValue() ? this.text.confirmRequired : null,
  );

  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);

  constructor() {
    this.confirmed.valueChanges.subscribe((value) => this.confirmValue.set(value));
    effect(() => {
      const id = this.keep();
      if (id) {
        untracked(() => void this.preselect(id));
      }
    });
  }

  /** Leaving with two files chosen and not merged asks first (cahier §9.4). */
  canLeave(): boolean | Promise<boolean> {
    if (this.done || !this.bothChosen()) {
      return true;
    }
    this.leaveOpen.set(true);
    return new Promise<boolean>((resolve) => {
      this.leaveAnswer = resolve;
    });
  }

  protected answerLeave(leave: boolean): void {
    this.leaveOpen.set(false);
    const answer = this.leaveAnswer;
    this.leaveAnswer = null;
    answer?.(leave);
  }

  protected slotTitle(slot: Slot): string {
    return slot === 0 ? this.text.first : this.text.second;
  }

  protected born(patient: Patient): string {
    return `${formatDate(patient.birth_date)} · ${ageLabel(patient.age)}`;
  }

  protected differs(row: Row): boolean {
    const [first, second] = this.chosen();
    return !!first && !!second && row.value(first) !== row.value(second);
  }

  private label(patient: Patient): string {
    return `${patient.file_number} (${patientName(patient)})`;
  }

  private async preselect(id: string): Promise<void> {
    try {
      const patient = await this.api.invoke(patientsRetrieve, { id }, silentErrors());
      if (patient.status === 'active') {
        this.setChosen(0, patient);
      }
    } catch (error: unknown) {
      if (asApiError(error).status !== 401) {
        this.notifications.error(this.text.loadError);
      }
    }
  }

  private setChosen(slot: Slot, patient: Patient | null): void {
    this.chosen.update((files) => {
      const next: [Patient | null, Patient | null] = [files[0], files[1]];
      next[slot] = patient;
      return next;
    });
  }

  private setSearch(slot: Slot, search: SlotSearch): void {
    this.searches.update((all) => {
      const next: [SlotSearch, SlotSearch] = [all[0], all[1]];
      next[slot] = search;
      return next;
    });
  }

  /** Active files matching the terms (EF-14 search), without the other chosen file. */
  protected async search(event: Event, slot: Slot): Promise<void> {
    event.preventDefault();
    const term = this.terms[slot].value.trim();
    if (!term || this.searches()[slot].pending) {
      return;
    }
    this.setSearch(slot, { pending: true, error: false, results: this.searches()[slot].results });
    try {
      const page = await this.api.invoke(patientsList, { search: term, page: 1 }, silentErrors());
      const other = this.chosen()[slot === 0 ? 1 : 0];
      this.setSearch(slot, {
        pending: false,
        error: false,
        results: page.results.filter((patient) => patient.id !== other?.id),
      });
    } catch (error: unknown) {
      this.setSearch(slot, {
        pending: false,
        error: asApiError(error).status !== 401,
        results: null,
      });
    }
  }

  protected choose(slot: Slot, patient: Patient): void {
    const other = this.chosen()[slot === 0 ? 1 : 0];
    if (other?.id === patient.id) {
      this.notifications.error(this.text.sameFile);
      return;
    }
    this.setChosen(slot, patient);
    this.setSearch(slot, IDLE);
  }

  protected clear(slot: Slot): void {
    this.setChosen(slot, null);
    this.terms[slot].setValue('');
  }

  protected closeConfirm(): void {
    if (!this.pending()) {
      this.confirmOpen.set(false);
      this.confirmed.setValue(false);
      this.confirmTouched.set(false);
    }
  }

  /** EF-16: explicit confirmation, both versions checked (RG-26), audited by the API. */
  protected async merge(event: Event): Promise<void> {
    event.preventDefault();
    const pair = this.pair();
    if (!pair || this.pending()) {
      return;
    }
    if (!this.confirmed.value) {
      this.confirmTouched.set(true);
      document.getElementById('merge-confirm-check')?.focus();
      return;
    }
    this.pending.set(true);
    try {
      const kept = await this.api.invoke(
        patientsMerge,
        {
          id: pair.kept.id,
          body: {
            source_id: pair.source.id,
            source_version: pair.source.version,
            version: pair.kept.version,
            confirm: true,
          },
        },
        silentErrors(),
      );
      this.done = true;
      this.notifications.success(this.text.done(pair.source.file_number, kept.file_number));
      this.pending.set(false);
      this.closeConfirm();
      void this.router.navigateByUrl(patientUrl(kept));
    } catch (error: unknown) {
      this.pending.set(false);
      this.closeConfirm();
      const apiError = asApiError(error);
      if (apiError.status === 401) {
        return;
      }
      this.notifications.error(apiError.message);
      void this.refresh();
    }
  }

  /** After a refusal (stale version, CIN conflict…), the chosen files are read again. */
  private async refresh(): Promise<void> {
    for (const slot of this.slots) {
      const patient = this.chosen()[slot];
      if (!patient) continue;
      try {
        const fresh = await this.api.invoke(patientsRetrieve, { id: patient.id }, silentErrors());
        this.setChosen(slot, fresh.status === 'active' ? fresh : null);
      } catch {
        this.setChosen(slot, null);
      }
    }
  }
}
