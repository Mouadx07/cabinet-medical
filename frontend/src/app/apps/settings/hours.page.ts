import { ChangeDetectionStrategy, Component, DestroyRef, inject, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule } from '@angular/forms';

import { Api, settingsOpeningHoursList, settingsOpeningHoursUpdate } from '../../core/api';
import { OpeningHours } from '../../core/api/models/opening-hours';
import { silentErrors } from '../../core/http/http-context';
import { fr } from '../../i18n/fr';
import { FormField, INPUT_CLASS, controlError, describedBy } from '../../ui/forms/form-field';
import { FormView } from '../../ui/form-view/form-view';
import { HasUnsavedChanges } from '../../ui/form-view/unsaved-changes.guard';
import { dayFieldValidator, toApiTime, toInputTime } from './settings.model';
import { recordState } from './settings-state';

const TIME_FIELDS = ['start', 'end', 'break_start', 'break_end'] as const;
type TimeField = (typeof TIME_FIELDS)[number];

interface DayForm {
  weekday: number;
  label: string;
  version: number;
  is_open: boolean;
  start: string;
  end: string;
  break_start: string;
  break_end: string;
}

/**
 * Opening hours and break of each weekday (EF-60, §11 « Horaire d’ouverture: Fin > début »).
 * The 7 days are saved at once (all or nothing), each with its version (RG-26). A closed
 * day has no times; its inputs are disabled. Errors appear under the field they concern,
 * from the same rules as the server.
 */
@Component({
  selector: 'mc-hours-page',
  imports: [FormField, FormView, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col gap-4 px-5 py-5' },
  template: `
    <mc-form-view
      [form]="form"
      [save]="save"
      [recordName]="text.recordName"
      [saveLabel]="text.save"
      [pendingLabel]="common.saving"
      [savedMessage]="text.saved"
      [loading]="state.loading()"
      [error]="state.loadError()"
      [errorTitle]="text.loadError"
      (saved)="onSaved($event)"
      (reload)="load()"
      (retry)="load()"
    >
      <div class="flex flex-col gap-1">
        <h1 class="font-display text-24 font-extrabold tracking-tight">{{ text.title }}</h1>
        <p class="text-13 text-text-muted">{{ text.intro }}</p>
      </div>
      <div class="flex flex-col divide-y divide-border" [formGroup]="form">
        @for (day of days.controls; track $index; let i = $index) {
          <fieldset
            class="grid grid-cols-1 gap-3 py-4 first:pt-0 md:grid-cols-[9rem_repeat(4,minmax(0,1fr))] md:items-start"
            [attr.data-testid]="'day-' + i"
          >
            <legend class="sr-only">{{ day.controls.label.value }}</legend>
            <div class="flex flex-col gap-1 md:pt-7">
              <span class="text-sm font-semibold text-text" aria-hidden="true">{{
                day.controls.label.value
              }}</span>
              <label class="inline-flex items-center gap-2 text-sm text-text">
                <input
                  type="checkbox"
                  class="size-4 accent-primary"
                  [attr.data-testid]="'open-' + i"
                  [formControl]="day.controls.is_open"
                />
                {{ day.controls.is_open.value ? text.open : text.closed }}
              </label>
            </div>
            @for (field of timeFields; track field) {
              <mc-form-field
                [fieldId]="fieldId(i, field)"
                [label]="labels[field]"
                [hint]="field === 'break_start' ? text.breakHint : null"
                [error]="error(i, field)"
              >
                <input
                  type="time"
                  step="300"
                  [id]="fieldId(i, field)"
                  [class]="inputClass"
                  [formControl]="day.controls[field]"
                  [attr.aria-invalid]="!!error(i, field)"
                  [attr.aria-describedby]="
                    describedBy(fieldId(i, field), field === 'break_start', error(i, field))
                  "
                />
              </mc-form-field>
            }
          </fieldset>
        }
      </div>
    </mc-form-view>
  `,
})
export class HoursPage implements HasUnsavedChanges {
  protected readonly text = fr.pages.settings.hours;
  protected readonly common = fr.pages.settings;
  protected readonly labels = this.text.fields;
  protected readonly timeFields = TIME_FIELDS;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly describedBy = describedBy;

  private readonly api = inject(Api);
  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly destroyRef = inject(DestroyRef);
  private readonly view = viewChild.required(FormView);
  protected readonly state = recordState<OpeningHours[]>();

  protected readonly days = new FormArray<ReturnType<typeof this.dayGroup>>([]);
  protected readonly form = new FormGroup({ days: this.days });

  constructor() {
    void this.load();
  }

  canLeave(): boolean | Promise<boolean> {
    return this.view().canLeave();
  }

  protected fieldId(index: number, field: TimeField): string {
    return `hours-${index}-${field}`;
  }

  protected error(index: number, field: TimeField): string | null {
    return controlError(this.days.at(index).controls[field]);
  }

  load(): Promise<void> {
    return this.state.load(
      () => this.api.invoke(settingsOpeningHoursList, {}, silentErrors()),
      (week) => this.reset(week),
    );
  }

  private dayGroup(day: DayForm) {
    const group = this.fb.group({
      weekday: [day.weekday],
      label: [day.label],
      version: [day.version],
      is_open: [day.is_open],
      start: [day.start, dayFieldValidator('start')],
      end: [day.end, dayFieldValidator('end')],
      break_start: [day.break_start, dayFieldValidator('break_start')],
      break_end: [day.break_end, dayFieldValidator('break_end')],
    });
    // Each field reads its siblings: re-check them all on any change of the day.
    group.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      for (const field of TIME_FIELDS) {
        group.controls[field].updateValueAndValidity({ emitEvent: false });
      }
    });
    group.controls.is_open.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((open) => this.toggle(group, open));
    this.toggle(group, day.is_open);
    return group;
  }

  /** A closed day has no times: its inputs are disabled (and not validated). */
  private toggle(group: ReturnType<typeof this.dayGroup>, open: boolean): void {
    for (const field of TIME_FIELDS) {
      const control = group.controls[field];
      if (open) {
        control.enable({ emitEvent: false });
      } else {
        control.disable({ emitEvent: false });
      }
    }
  }

  private reset(week: readonly OpeningHours[]): void {
    this.days.clear({ emitEvent: false });
    for (const day of week) {
      this.days.push(
        this.dayGroup({
          weekday: day.weekday,
          label: day.weekday_label,
          version: day.version,
          is_open: day.is_open,
          start: toInputTime(day.start),
          end: toInputTime(day.end),
          break_start: toInputTime(day.break_start),
          break_end: toInputTime(day.break_end),
        }),
        { emitEvent: false },
      );
    }
    this.form.markAsPristine();
    this.form.markAsUntouched();
  }

  protected readonly save = (value: { days: DayForm[] }) =>
    this.api.invoke(
      settingsOpeningHoursUpdate,
      {
        body: {
          days: value.days.map((day) => ({
            weekday: day.weekday,
            version: day.version,
            is_open: day.is_open,
            start: day.is_open ? toApiTime(day.start) : null,
            end: day.is_open ? toApiTime(day.end) : null,
            break_start: day.is_open ? toApiTime(day.break_start) : null,
            break_end: day.is_open ? toApiTime(day.break_end) : null,
          })),
        },
      },
      silentErrors(),
    );

  protected onSaved(result: unknown): void {
    const week = result as OpeningHours[];
    this.state.record.set(week);
    this.reset(week);
  }
}
