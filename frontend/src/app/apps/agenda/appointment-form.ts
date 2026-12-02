import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  FormControl,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import {
  Subject,
  catchError,
  debounceTime,
  distinctUntilChanged,
  from,
  map,
  of,
  switchMap,
} from 'rxjs';

import { Api, appointmentsCreate, patientsCreate, patientsList } from '../../core/api';
import { AgendaAppointmentType } from '../../core/api/models/agenda-appointment-type';
import { AgendaDoctor } from '../../core/api/models/agenda-doctor';
import { DuplicateCandidate } from '../../core/api/models/duplicate-candidate';
import { Appointment } from '../../core/api/models/appointment';
import { Patient } from '../../core/api/models/patient';
import { SexEnum } from '../../core/api/models/sex-enum';
import { SlotSuggestion } from '../../core/api/models/slot-suggestion';
import { applyServerErrors } from '../../core/forms/apply-server-errors';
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
import {
  fromClinicWall,
  toClinicWall,
  wallAt,
  wallDate,
  wallTime,
} from '../../ui/calendar-view/calendar-view.model';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import { formatDate, formatTime } from '../../ui/format/format';
import {
  FormField,
  INPUT_CLASS,
  controlError,
  describedBy,
  focusFirstInvalid,
} from '../../ui/forms/form-field';
import {
  AgendaRights,
  canManageDoctor,
  conflictSuggestions,
  isSlotConflict,
  patientLabel,
  suggestionLabel,
} from './agenda.model';

/** Where the form starts: the clicked slot, or today from « Nouveau rendez-vous ». */
export interface AppointmentDraft {
  readonly date: string;
  readonly time: string;
  /** Swept length; `null` = the type's default duration (EF-26). */
  readonly minutes: number | null;
  readonly doctor: string;
}

interface ChosenPatient {
  readonly id: string;
  readonly name: string;
  readonly fileNumber: string;
}

const SEARCH_DEBOUNCE_MS = 300;
const MAX_RESULTS = 8;
let nextId = 0;

/** RG-10: 5 to 120 min, by steps of 5. */
export function durationValidator(control: AbstractControl): ValidationErrors | null {
  const raw = control.value as number | string | null;
  if (raw === null || raw === '') return null;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 5 && value <= 120 && value % 5 === 0
    ? null
    : { duration: fr.pages.agenda.form.durationInvalid };
}

/** RG-10: a start on the 5-minute grid. */
export function timeValidator(control: AbstractControl): ValidationErrors | null {
  const value = control.value as string;
  if (!value) return null;
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return match && Number(match[1]) < 24 && Number(match[2]) % 5 === 0
    ? null
    : { time: fr.pages.agenda.form.timeInvalid };
}

/**
 * Booking form of the agenda (EF-26, EF-27): patient found by search or created on the spot
 * (EF-12 fields), doctor, type (its default duration), date, time, duration, motif. A
 * refused slot (409) lists the 3 next free slots; picking one fills date and time. Shown in
 * the quick popover of a clicked slot or in the « Nouveau rendez-vous » window. Asks before
 * dropping a typed form (§9.4).
 */
@Component({
  selector: 'mc-appointment-form',
  imports: [FormField, ModalDialog, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <form [formGroup]="form" novalidate (ngSubmit)="submit()" data-testid="appointment-form">
      <div class="flex flex-col gap-3">
        <fieldset class="flex flex-col gap-2">
          <legend class="mb-1 text-sm font-medium text-text">{{ text.patient }}</legend>
          @if (patient(); as chosen) {
            <div
              class="flex items-center justify-between gap-2 rounded-control border border-border bg-surface-muted px-3 py-2 text-sm"
              data-testid="chosen-patient"
            >
              <span
                ><span class="font-semibold">{{ chosen.name }}</span>
                <span class="text-text-muted"> · {{ chosen.fileNumber }}</span></span
              >
              <button type="button" [class]="linkClass" (click)="clearPatient()">
                {{ text.patientChange }}
              </button>
            </div>
          } @else if (quick()) {
            <div formGroupName="quick" class="grid grid-cols-2 gap-2" data-testid="quick-create">
              <mc-form-field
                [fieldId]="id + '-last'"
                [label]="text.lastName"
                [error]="err('quick.last_name')"
              >
                <input
                  [id]="id + '-last'"
                  formControlName="last_name"
                  autocomplete="off"
                  [class]="inputClass"
                  [attr.aria-invalid]="invalid('quick.last_name')"
                  [attr.aria-describedby]="describe('quick.last_name', id + '-last')"
                />
              </mc-form-field>
              <mc-form-field
                [fieldId]="id + '-first'"
                [label]="text.firstName"
                [error]="err('quick.first_name')"
              >
                <input
                  [id]="id + '-first'"
                  formControlName="first_name"
                  autocomplete="off"
                  [class]="inputClass"
                  [attr.aria-invalid]="invalid('quick.first_name')"
                  [attr.aria-describedby]="describe('quick.first_name', id + '-first')"
                />
              </mc-form-field>
              <mc-form-field [fieldId]="id + '-sex'" [label]="text.sex" [error]="err('quick.sex')">
                <select
                  [id]="id + '-sex'"
                  formControlName="sex"
                  [class]="inputClass"
                  [attr.aria-invalid]="invalid('quick.sex')"
                  [attr.aria-describedby]="describe('quick.sex', id + '-sex')"
                >
                  <option value="">{{ text.chooseSex }}</option>
                  <option value="F">{{ text.sexes.F }}</option>
                  <option value="M">{{ text.sexes.M }}</option>
                </select>
              </mc-form-field>
              <mc-form-field
                [fieldId]="id + '-birth'"
                [label]="text.birthDate"
                [error]="err('quick.birth_date')"
              >
                <input
                  [id]="id + '-birth'"
                  type="date"
                  formControlName="birth_date"
                  [class]="inputClass"
                  [attr.aria-invalid]="invalid('quick.birth_date')"
                  [attr.aria-describedby]="describe('quick.birth_date', id + '-birth')"
                />
              </mc-form-field>
              <mc-form-field
                class="col-span-2"
                [fieldId]="id + '-phone'"
                [label]="text.phone"
                [hint]="text.phoneHint"
                [error]="err('quick.phone')"
              >
                <input
                  [id]="id + '-phone'"
                  type="tel"
                  formControlName="phone"
                  autocomplete="off"
                  [class]="inputClass"
                  [attr.aria-invalid]="invalid('quick.phone')"
                  [attr.aria-describedby]="describe('quick.phone', id + '-phone', true)"
                />
              </mc-form-field>
            </div>
            @if (duplicates().length > 0) {
              <div
                role="alert"
                data-testid="duplicate"
                class="flex flex-col gap-2 rounded-control bg-warning-tint px-3 py-2 text-sm text-text"
              >
                <p>{{ dup.intro(duplicates().length) }}</p>
                <ul [attr.aria-label]="dup.listLabel" class="flex flex-col gap-1">
                  @for (candidate of duplicates(); track candidate.patient.id) {
                    <li
                      class="flex flex-wrap items-center justify-between gap-2"
                      data-testid="duplicate-candidate"
                    >
                      <span
                        ><span class="font-semibold">{{ candidateName(candidate) }}</span>
                        <span class="text-text-muted">
                          · {{ candidate.patient.file_number }} ·
                          {{ dup.match[candidate.match] }}</span
                        ></span
                      >
                      @if (candidate.patient.status === 'active') {
                        <button
                          type="button"
                          data-testid="duplicate-use"
                          [class]="linkClass"
                          [attr.aria-label]="
                            text.useCandidateNamed(
                              candidateName(candidate),
                              candidate.patient.file_number
                            )
                          "
                          (click)="useCandidate(candidate)"
                        >
                          {{ text.useCandidate }}
                        </button>
                      }
                    </li>
                  }
                </ul>
                <mc-form-field
                  [fieldId]="id + '-justification'"
                  [label]="dup.justification"
                  [hint]="dup.justificationHint"
                  [error]="justificationError()"
                >
                  <textarea
                    [id]="id + '-justification'"
                    data-testid="duplicate-justification"
                    rows="2"
                    maxlength="500"
                    [formControl]="justification"
                    [class]="inputClass + ' h-auto py-2'"
                    [attr.aria-invalid]="justificationError() !== null"
                    [attr.aria-describedby]="
                      describedById(id + '-justification', justificationError())
                    "
                  ></textarea>
                </mc-form-field>
              </div>
            }
            <button type="button" [class]="linkClass + ' self-start'" (click)="useSearch()">
              {{ text.quickCreateCancel }}
            </button>
          } @else {
            <label [for]="id + '-search'" class="sr-only">{{ text.patientSearch }}</label>
            <input
              [id]="id + '-search'"
              type="search"
              data-testid="patient-search"
              autocomplete="off"
              [class]="inputClass"
              [placeholder]="text.patientSearchPlaceholder"
              [attr.aria-invalid]="patientMissing()"
              [attr.aria-describedby]="patientMissing() ? id + '-patient-error' : null"
              (input)="search($any($event.target).value)"
            />
            @if (searchError()) {
              <p class="text-xs font-medium text-danger">{{ text.patientSearchError }}</p>
            } @else if (results(); as list) {
              @if (list.length === 0) {
                <p class="text-xs text-text-muted" data-testid="patient-none">
                  {{ text.patientNone }}
                </p>
              } @else {
                <ul [attr.aria-label]="text.patientResults" class="flex flex-col gap-1">
                  @for (row of list; track row.id) {
                    <li>
                      <button
                        type="button"
                        data-testid="patient-result"
                        class="flex w-full items-center justify-between rounded-chip px-2 py-1.5 text-left text-sm hover:bg-bg"
                        (click)="choose(row)"
                      >
                        <span class="font-medium">{{ row.first_name }} {{ row.last_name }}</span>
                        <span class="text-xs text-text-muted">{{ row.file_number }}</span>
                      </button>
                    </li>
                  }
                </ul>
              }
            }
            @if (patientMissing()) {
              <p [id]="id + '-patient-error'" class="text-xs font-medium text-danger">
                {{ text.patientRequired }}
              </p>
            }
            <button
              type="button"
              data-testid="quick-create-toggle"
              [class]="linkClass + ' self-start'"
              (click)="useQuickCreate()"
            >
              {{ text.quickCreate }}
            </button>
          }
        </fieldset>

        <div class="grid grid-cols-2 gap-2">
          <mc-form-field [fieldId]="id + '-doctor'" [label]="text.doctor" [error]="err('doctor')">
            <select
              [id]="id + '-doctor'"
              formControlName="doctor"
              [class]="inputClass"
              [attr.aria-invalid]="invalid('doctor')"
              [attr.aria-describedby]="describe('doctor', id + '-doctor')"
            >
              <option value="">{{ text.chooseDoctor }}</option>
              @for (doctor of bookableDoctors(); track doctor.id) {
                <option [value]="doctor.id">{{ doctor.full_name }}</option>
              }
            </select>
          </mc-form-field>
          <mc-form-field [fieldId]="id + '-type'" [label]="text.type" [error]="err('type')">
            <select
              [id]="id + '-type'"
              formControlName="type"
              [class]="inputClass"
              [attr.aria-invalid]="invalid('type')"
              [attr.aria-describedby]="describe('type', id + '-type')"
              (change)="onTypeChange()"
            >
              <option value="">{{ text.chooseType }}</option>
              @for (type of types(); track type.id) {
                <option [value]="type.id">
                  {{ type.label }} ({{ type.default_duration }} min)
                </option>
              }
            </select>
          </mc-form-field>
          <mc-form-field [fieldId]="id + '-date'" [label]="text.date" [error]="err('date')">
            <input
              [id]="id + '-date'"
              type="date"
              formControlName="date"
              [class]="inputClass"
              [attr.aria-invalid]="invalid('date')"
              [attr.aria-describedby]="describe('date', id + '-date')"
            />
          </mc-form-field>
          <mc-form-field [fieldId]="id + '-time'" [label]="text.time" [error]="err('time')">
            <input
              [id]="id + '-time'"
              type="time"
              step="300"
              formControlName="time"
              [class]="inputClass"
              [attr.aria-invalid]="invalid('time')"
              [attr.aria-describedby]="describe('time', id + '-time')"
            />
          </mc-form-field>
          <mc-form-field
            [fieldId]="id + '-duration'"
            [label]="text.duration"
            [hint]="text.durationHint"
            [error]="err('duration')"
          >
            <input
              [id]="id + '-duration'"
              type="number"
              min="5"
              max="120"
              step="5"
              formControlName="duration"
              [class]="inputClass"
              [attr.aria-invalid]="invalid('duration')"
              [attr.aria-describedby]="describe('duration', id + '-duration', true)"
              (input)="durationEdited = true"
            />
          </mc-form-field>
          <mc-form-field
            [fieldId]="id + '-reason'"
            [label]="text.reason"
            [hint]="text.reasonHint"
            [error]="err('reason')"
          >
            <input
              [id]="id + '-reason'"
              formControlName="reason"
              maxlength="255"
              autocomplete="off"
              [class]="inputClass"
              [attr.aria-invalid]="invalid('reason')"
              [attr.aria-describedby]="describe('reason', id + '-reason', true)"
            />
          </mc-form-field>
        </div>

        @if (banner(); as message) {
          <div
            role="alert"
            data-testid="form-banner"
            class="rounded-control bg-danger-tint px-3 py-2 text-sm text-text"
          >
            <p>{{ message }}</p>
            @if (suggestions(); as slots) {
              @if (slots.length > 0) {
                <p class="mt-2 font-medium">{{ agendaText.conflict.suggestionsTitle }}</p>
                <ul class="mt-1 flex flex-wrap gap-2" data-testid="suggestions">
                  @for (slot of slots; track slot.start) {
                    <li>
                      <button
                        type="button"
                        data-testid="suggestion"
                        [class]="secondaryClass"
                        [attr.aria-label]="agendaText.conflict.pick(label(slot))"
                        (click)="pick(slot)"
                      >
                        {{ label(slot) }}
                      </button>
                    </li>
                  }
                </ul>
              } @else {
                <p class="mt-2">{{ agendaText.conflict.noSuggestion }}</p>
              }
            }
          </div>
        }

        <div class="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            data-testid="form-close"
            [class]="secondaryClass"
            (click)="requestClose()"
          >
            {{ text.close }}
          </button>
          <button
            type="submit"
            data-testid="form-submit"
            [class]="primaryClass"
            [disabled]="pending()"
            [attr.aria-busy]="pending()"
          >
            @if (pending()) {
              <span [class]="spinnerClass" aria-hidden="true"></span>
            }
            {{ text.submit }}
          </button>
        </div>
      </div>
    </form>

    <mc-modal-dialog [open]="leaveOpen()" [heading]="text.leaveHeading" dialogRole="alertdialog">
      <p body>{{ text.leaveBody }}</p>
      <div class="flex justify-end gap-2">
        <button
          type="button"
          data-testid="leave-stay"
          [class]="secondaryClass"
          (click)="answerLeave(false)"
          cdkFocusInitial
        >
          {{ text.stay }}
        </button>
        <button
          type="button"
          data-testid="leave-confirm"
          [class]="primaryClass"
          (click)="answerLeave(true)"
        >
          {{ text.leave }}
        </button>
      </div>
    </mc-modal-dialog>
  `,
})
export class AppointmentForm implements OnInit {
  readonly draft = input.required<AppointmentDraft>();
  readonly doctors = input.required<readonly AgendaDoctor[]>();
  readonly types = input.required<readonly AgendaAppointmentType[]>();
  readonly rights = input.required<AgendaRights>();

  readonly saved = output<Appointment>();
  readonly closed = output();

  protected readonly text = fr.pages.agenda.form;
  protected readonly agendaText = fr.pages.agenda;
  protected readonly id = `mc-appointment-${nextId++}`;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly linkClass = LINK_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;

  private readonly api = inject(Api);
  private readonly notifications = inject(NotificationService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly form = inject(FormBuilder).nonNullable.group({
    doctor: ['', Validators.required],
    type: ['', Validators.required],
    date: ['', Validators.required],
    time: ['', [Validators.required, timeValidator]],
    duration: [20 as number | null, [Validators.required, durationValidator]],
    reason: [''],
    quick: inject(FormBuilder).nonNullable.group({
      last_name: ['', Validators.required],
      first_name: ['', Validators.required],
      sex: ['' as SexEnum | '', Validators.required],
      birth_date: ['', Validators.required],
      phone: ['', Validators.required],
    }),
  });

  protected readonly patient = signal<ChosenPatient | null>(null);
  protected readonly quick = signal(false);
  protected readonly results = signal<readonly Patient[] | null>(null);
  protected readonly searchError = signal(false);
  protected readonly patientMissing = signal(false);
  /** RG-05: the files of the same identity found by the API, before creating anyway. */
  protected readonly duplicates = signal<readonly DuplicateCandidate[]>([]);
  protected readonly dup = fr.pages.patients.duplicates;
  /** RG-05: why it is another person (audited by the API); required once duplicates show. */
  protected readonly justification = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(500)],
  });
  protected readonly pending = signal(false);
  protected readonly banner = signal<string | null>(null);
  protected readonly suggestions = signal<readonly SlotSuggestion[] | null>(null);
  protected readonly leaveOpen = signal(false);
  protected readonly bookableDoctors = computed(() =>
    this.doctors().filter((doctor) => canManageDoctor(this.rights(), doctor.id)),
  );
  protected durationEdited = false;

  private readonly terms = new Subject<string>();
  private leaveAnswer: ((leave: boolean) => void) | null = null;
  /** The patient created by the quick form, reused if the booking is retried. */
  private createdPatient: ChosenPatient | null = null;
  private searched = false;

  constructor() {
    this.form.controls.quick.disable();
    this.terms
      .pipe(
        map((term) => term.trim()),
        debounceTime(SEARCH_DEBOUNCE_MS),
        distinctUntilChanged(),
        switchMap((term) => {
          if (term.length < 2) return of(null);
          return from(
            this.api.invoke(patientsList, { search: term, status: 'active' }, silentErrors()),
          ).pipe(
            map((page) => page.results.slice(0, MAX_RESULTS)),
            catchError(() => of('error' as const)),
          );
        }),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe((rows) => {
        this.searchError.set(rows === 'error');
        this.results.set(rows === 'error' ? null : rows);
      });
  }

  ngOnInit(): void {
    const draft = this.draft();
    const doctors = this.bookableDoctors();
    const doctor = canManageDoctor(this.rights(), draft.doctor)
      ? draft.doctor
      : doctors.length === 1
        ? doctors[0].id
        : '';
    this.form.patchValue({ doctor, date: draft.date, time: draft.time });
    if (draft.minutes !== null) {
      this.form.controls.duration.setValue(draft.minutes);
      this.durationEdited = true;
    }
    if (this.types().length === 1) {
      this.form.controls.type.setValue(this.types()[0].id);
      this.onTypeChange();
    }
    this.form.markAsPristine();
  }

  /** Something typed that a close would lose. */
  dirty(): boolean {
    return this.form.dirty || this.patient() !== null || this.searched;
  }

  /** For the route guard and the popover: asks before dropping a typed form (§9.4). */
  canLeave(): boolean | Promise<boolean> {
    if (!this.dirty() || this.pending()) return !this.dirty();
    this.leaveAnswer?.(false);
    this.leaveOpen.set(true);
    return new Promise<boolean>((resolve) => (this.leaveAnswer = resolve));
  }

  async requestClose(): Promise<void> {
    if (await this.canLeave()) this.closed.emit();
  }

  protected answerLeave(leave: boolean): void {
    this.leaveOpen.set(false);
    this.leaveAnswer?.(leave);
    this.leaveAnswer = null;
  }

  protected search(term: string): void {
    this.searched = true;
    this.patientMissing.set(false);
    this.terms.next(term);
  }

  protected choose(row: Pick<Patient, 'id' | 'file_number' | 'first_name' | 'last_name'>): void {
    this.patient.set({
      id: row.id,
      name: patientLabel({ patient: row }),
      fileNumber: row.file_number,
    });
    this.patientMissing.set(false);
    this.results.set(null);
  }

  protected clearPatient(): void {
    this.patient.set(null);
    this.createdPatient = null;
    this.results.set(null);
  }

  protected useQuickCreate(): void {
    this.quick.set(true);
    this.patientMissing.set(false);
    this.form.controls.quick.enable();
  }

  protected useSearch(): void {
    this.quick.set(false);
    this.duplicates.set([]);
    this.justification.reset('');
    this.form.controls.quick.disable();
  }

  /** RG-05: the existing file is the right person: book for it instead. */
  protected useCandidate(candidate: DuplicateCandidate): void {
    this.choose(candidate.patient);
    this.useSearch();
  }

  protected candidateName(candidate: DuplicateCandidate): string {
    return patientLabel({ patient: candidate.patient });
  }

  protected justificationError(): string | null {
    const control = this.justification;
    if (!control.touched || control.valid) return null;
    return control.hasError('required') ? this.dup.justificationRequired : controlError(control);
  }

  protected describedById(fieldId: string, error: string | null): string | null {
    return describedBy(fieldId, true, error);
  }

  /** EF-26: the type gives the default duration, unless the user typed one. */
  protected onTypeChange(): void {
    const type = this.types().find((row) => row.id === this.form.controls.type.value);
    if (type && !this.durationEdited) this.form.controls.duration.setValue(type.default_duration);
  }

  protected label(slot: SlotSuggestion): string {
    return suggestionLabel(slot);
  }

  /** EF-27: a proposed slot fills date and time; the user then saves. */
  protected pick(slot: SlotSuggestion): void {
    const wall = toClinicWall(slot.start);
    this.form.patchValue({ date: wallDate(wall), time: wallTime(wall) });
    this.form.markAsDirty();
    this.banner.set(null);
    this.suggestions.set(null);
    this.host.nativeElement.querySelector<HTMLElement>('[data-testid="form-submit"]')?.focus();
  }

  protected err(path: string): string | null {
    return controlError(this.form.get(path));
  }

  protected invalid(path: string): boolean {
    return this.err(path) !== null;
  }

  protected describe(path: string, fieldId: string, hint = false): string | null {
    return describedBy(fieldId, hint, this.err(path));
  }

  async submit(): Promise<void> {
    if (this.pending()) return;
    this.banner.set(null);
    this.suggestions.set(null);
    this.form.markAllAsTouched();
    const noPatient = !this.patient() && !this.quick();
    this.patientMissing.set(noPatient);
    if (this.form.invalid || noPatient) {
      focusFirstInvalid(this.host.nativeElement, this.injector);
      return;
    }
    this.pending.set(true);
    try {
      const patient = this.patient() ?? (await this.createPatient());
      if (patient) await this.book(patient);
    } finally {
      this.pending.set(false);
    }
  }

  private async createPatient(): Promise<ChosenPatient | null> {
    if (this.createdPatient) return this.createdPatient;
    const quick = this.form.controls.quick.getRawValue();
    const justify = this.duplicates().length > 0;
    if (justify) {
      this.justification.markAsTouched();
      if (this.justification.invalid) {
        focusFirstInvalid(this.host.nativeElement, this.injector);
        return null;
      }
    }
    try {
      const created = await this.api.invoke(
        patientsCreate,
        {
          body: {
            ...quick,
            sex: quick.sex as SexEnum,
            ...(justify ? { duplicate_justification: this.justification.value.trim() } : {}),
          },
        },
        silentErrors(),
      );
      const chosen = {
        id: created.id,
        name: patientLabel({ patient: created }),
        fileNumber: created.file_number,
      };
      this.createdPatient = chosen;
      this.notifications.success(this.text.patientCreated(chosen.name));
      this.patient.set(chosen);
      this.useSearch();
      return chosen;
    } catch (failure) {
      const error = asApiError(failure);
      if (error.code === 'duplicate_suspected') {
        const candidates = error.extra['candidates'];
        this.duplicates.set(Array.isArray(candidates) ? (candidates as DuplicateCandidate[]) : []);
        if (this.duplicates().length === 0) this.banner.set(error.message);
        afterNextRender(
          () =>
            this.host.nativeElement
              .querySelector<HTMLElement>(
                '[data-testid="duplicate-use"], [data-testid="duplicate-justification"]',
              )
              ?.focus(),
          { injector: this.injector },
        );
      } else if (error.status === 400) {
        const unmatched = applyServerErrors(this.form.controls.quick, error);
        if (unmatched.length) this.banner.set(unmatched.join(' '));
        focusFirstInvalid(this.host.nativeElement, this.injector);
      } else {
        this.banner.set(error.message);
      }
      return null;
    }
  }

  private async book(patient: ChosenPatient): Promise<void> {
    const value = this.form.getRawValue();
    try {
      const appointment = await this.api.invoke(
        appointmentsCreate,
        {
          body: {
            patient: patient.id,
            doctor: value.doctor,
            type: value.type,
            start: fromClinicWall(wallAt(value.date, value.time)),
            duration: Number(value.duration),
            reason: value.reason.trim(),
          },
        },
        silentErrors(),
      );
      this.form.markAsPristine();
      this.searched = false;
      this.notifications.success(
        this.text.created(
          patient.name,
          formatDate(appointment.start),
          formatTime(appointment.start),
        ),
      );
      this.saved.emit(appointment);
    } catch (failure) {
      const error = asApiError(failure);
      if (isSlotConflict(error)) {
        this.banner.set(error.message);
        this.suggestions.set(conflictSuggestions(error));
      } else if (error.status === 400) {
        const unmatched = applyServerErrors(this.form, error);
        if (unmatched.length) this.banner.set(unmatched.join(' '));
        focusFirstInvalid(this.host.nativeElement, this.injector);
      } else {
        this.banner.set(error.message);
      }
    }
  }
}
