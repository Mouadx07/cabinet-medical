import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';

import {
  Api,
  settingsActsList,
  settingsAppointmentTypesCreate,
  settingsAppointmentTypesPartialUpdate,
  settingsAppointmentTypesRetrieve,
} from '../../core/api';
import { Act } from '../../core/api/models/act';
import { AppointmentColorEnum } from '../../core/api/models/appointment-color-enum';
import { AppointmentType } from '../../core/api/models/appointment-type';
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
import { FormField, INPUT_CLASS, controlError, describedBy } from '../../ui/forms/form-field';
import { FORM_COLUMNS_CLASS, FormLatest, FormView } from '../../ui/form-view/form-view';
import { CompareFields } from '../../ui/form-view/form-view.model';
import { StatusControl } from '../../ui/form-view/status-control';
import { HasUnsavedChanges } from '../../ui/form-view/unsaved-changes.guard';
import { RecordBreadcrumb } from './record-breadcrumb';
import {
  ACTIVE_OPTIONS,
  ActiveStatus,
  COLORS,
  COLOR_LABELS,
  DURATION_STEP,
  MAX_DURATION,
  MIN_DURATION,
  TYPES_URL,
  actName,
  activeStatus,
  colorTokens,
  durationValidator,
  recordUrl,
} from './settings.model';
import { allPages, recordState } from './settings-state';

/**
 * One appointment type (EF-61): label, default duration (5–120 min on the 5-minute grid,
 * RG-10), colour in the agenda (a tile tone, tokens only — D-42) and default act. Deactivated,
 * never deleted (appointments keep their type). Version-checked (RG-26).
 */
@Component({
  selector: 'mc-appointment-type-form-page',
  imports: [FormField, FormView, ModalDialog, ReactiveFormsModule, RecordBreadcrumb, StatusControl],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col gap-4 px-5 py-5' },
  template: `
    <mc-record-breadcrumb [listUrl]="listUrl" [listLabel]="menus.types" [current]="name()" />
    <mc-form-view
      [form]="form"
      [save]="save"
      [recordName]="name()"
      [saveLabel]="isNew() ? text.create : text.save"
      [pendingLabel]="isNew() ? common.creating : common.saving"
      [savedMessage]="savedMessage"
      [loading]="state.loading()"
      [error]="state.loadError()"
      [errorTitle]="common.loadErrorOne"
      [compareFields]="isNew() ? null : compareFields"
      [fetchLatest]="isNew() ? null : fetchLatest"
      (saved)="onSaved($event)"
      (reload)="load()"
      (retry)="load()"
    >
      @if (state.record(); as item) {
        <mc-status-control
          formStatus
          [label]="common.statusLabel"
          [options]="statusOptions"
          [value]="status(item)"
          [allowed]="[status(item) === 'active' ? 'inactive' : 'active']"
          [pending]="actionPending()"
          (statusChange)="pending.set($any($event))"
        />
      }
      <h1 class="font-display text-24 font-extrabold tracking-tight" data-testid="type-heading">
        {{ name() }}
      </h1>
      <div [class]="columnsClass">
        <mc-form-field fieldId="type-label" [label]="labels.label" [error]="error('label')">
          <input
            id="type-label"
            type="text"
            autocomplete="off"
            [class]="inputClass"
            [formControl]="form.controls.label"
            [attr.aria-invalid]="!!error('label')"
            [attr.aria-describedby]="describedBy('type-label', false, error('label'))"
          />
        </mc-form-field>
        <mc-form-field
          fieldId="type-duration"
          [label]="labels.default_duration"
          [hint]="text.durationHint"
          [error]="error('default_duration')"
        >
          <input
            id="type-duration"
            type="number"
            inputmode="numeric"
            [min]="minDuration"
            [max]="maxDuration"
            [step]="durationStep"
            [class]="inputClass"
            [formControl]="form.controls.default_duration"
            [attr.aria-invalid]="!!error('default_duration')"
            [attr.aria-describedby]="describedBy('type-duration', true, error('default_duration'))"
          />
        </mc-form-field>
        <mc-form-field
          fieldId="type-act"
          [label]="labels.default_act"
          [hint]="actsError() ? text.actsLoadError : text.actHint"
          [error]="error('default_act')"
        >
          <select
            id="type-act"
            [class]="inputClass"
            [formControl]="form.controls.default_act"
            [attr.aria-invalid]="!!error('default_act')"
            [attr.aria-describedby]="describedBy('type-act', true, error('default_act'))"
          >
            <option value="">{{ text.noAct }}</option>
            @for (act of actOptions(); track act.id) {
              <option [value]="act.id">{{ actLabel(act) }}</option>
            }
          </select>
        </mc-form-field>
        <fieldset class="flex flex-col gap-2" data-testid="type-colors">
          <legend class="mb-1 text-sm font-medium text-text">{{ labels.color }}</legend>
          <div class="flex flex-wrap gap-2">
            @for (color of colors; track color) {
              <label
                class="inline-flex cursor-pointer items-center gap-2 rounded-pill border border-border px-3 py-1.5 text-13 has-[:checked]:border-primary has-[:checked]:font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary"
              >
                <input
                  type="radio"
                  name="type-color"
                  class="sr-only"
                  [value]="color"
                  [formControl]="form.controls.color"
                />
                <span
                  aria-hidden="true"
                  class="size-4 rounded-full border"
                  [style.background-color]="tokens(color).tint"
                  [style.border-color]="tokens(color).ink"
                ></span>
                {{ colorLabels[color] }}
              </label>
            }
          </div>
        </fieldset>
      </div>
    </mc-form-view>

    <mc-modal-dialog
      [open]="pending() !== null"
      [heading]="dialog().heading"
      dialogRole="alertdialog"
      [dismissible]="!actionPending()"
      (dismissed)="closeDialog()"
    >
      <p body data-testid="action-body">{{ dialog().body }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          cdkFocusInitial
          data-testid="action-cancel"
          [class]="secondaryClass"
          [disabled]="actionPending()"
          (click)="closeDialog()"
        >
          {{ common.cancel }}
        </button>
        <button
          type="button"
          data-testid="action-confirm"
          [class]="pending() === 'active' ? primaryClass : dangerClass"
          [disabled]="actionPending()"
          (click)="confirm()"
        >
          @if (actionPending()) {
            <span [class]="spinnerClass" aria-hidden="true"></span>{{ common.pending }}
          } @else {
            {{ dialog().confirm }}
          }
        </button>
      </div>
    </mc-modal-dialog>
  `,
})
export class AppointmentTypeFormPage implements HasUnsavedChanges {
  /** Route parameter: a type id, or `new`. */
  readonly id = input.required<string>();

  protected readonly text = fr.pages.settings.types;
  protected readonly common = fr.pages.settings;
  protected readonly menus = fr.pages.settings.menus;
  protected readonly labels = this.text.fields;
  protected readonly listUrl = TYPES_URL;
  protected readonly statusOptions = ACTIVE_OPTIONS;
  protected readonly status = activeStatus;
  protected readonly colors = COLORS;
  protected readonly colorLabels = COLOR_LABELS;
  protected readonly tokens = colorTokens;
  protected readonly actLabel = actName;
  protected readonly minDuration = MIN_DURATION;
  protected readonly maxDuration = MAX_DURATION;
  protected readonly durationStep = DURATION_STEP;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly columnsClass = FORM_COLUMNS_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly compareFields: CompareFields = {
    label: this.labels.label,
    default_duration: this.labels.default_duration,
    color: {
      label: this.labels.color,
      format: (value) => COLOR_LABELS[value as AppointmentColorEnum],
    },
  };

  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);
  private readonly view = viewChild.required(FormView);
  protected readonly state = recordState<AppointmentType>();

  protected readonly isNew = computed(() => this.id() === 'new');
  protected readonly name = computed(() => this.state.record()?.label ?? this.text.newTitle);

  private readonly acts = signal<readonly Act[]>([]);
  protected readonly actsError = signal(false);
  /** Active acts, plus the current default act even if it was deactivated since. */
  protected readonly actOptions = computed(() => {
    const current = this.state.record()?.default_act;
    return this.acts().filter((act) => act.is_active || act.id === current);
  });

  protected readonly form = inject(FormBuilder).nonNullable.group({
    label: ['', [Validators.required, Validators.maxLength(80)]],
    default_duration: new FormControl<number | null>(null, {
      validators: [Validators.required, durationValidator],
    }),
    color: ['teal' as AppointmentColorEnum, Validators.required],
    default_act: [''],
  });

  protected readonly pending = signal<ActiveStatus | null>(null);
  protected readonly actionPending = signal(false);
  protected readonly dialog = computed(() => {
    const action = this.pending();
    if (!action) return { heading: '', body: '', confirm: '' };
    const texts = this.text.statusAction[action];
    const name = this.name();
    return { heading: texts.heading(name), body: texts.body(name), confirm: texts.confirm };
  });

  constructor() {
    void this.loadActs();
    effect(() => {
      this.id();
      untracked(() => void this.load());
    });
  }

  canLeave(): boolean | Promise<boolean> {
    return this.view().canLeave();
  }

  protected error(name: 'label' | 'default_duration' | 'default_act'): string | null {
    return controlError(this.form.controls[name]);
  }

  private async loadActs(): Promise<void> {
    try {
      this.acts.set(
        await allPages((page) => this.api.invoke(settingsActsList, { page }, silentErrors())),
      );
    } catch {
      this.actsError.set(true);
    }
  }

  load(): Promise<void> {
    if (this.isNew()) {
      return Promise.resolve();
    }
    return this.state.load(
      () => this.api.invoke(settingsAppointmentTypesRetrieve, { id: this.id() }, silentErrors()),
      (item) => this.reset(item),
    );
  }

  private reset(item: AppointmentType): void {
    this.form.reset({
      label: item.label,
      default_duration: item.default_duration,
      color: item.color,
      default_act: item.default_act ?? '',
    });
  }

  protected readonly save = (value: ReturnType<typeof this.form.getRawValue>) => {
    const body = {
      label: value.label,
      default_duration: Number(value.default_duration),
      color: value.color,
      default_act: value.default_act || null,
    };
    const item = this.state.record();
    if (!item) {
      return this.api.invoke(settingsAppointmentTypesCreate, { body }, silentErrors());
    }
    return this.api.invoke(
      settingsAppointmentTypesPartialUpdate,
      { id: item.id, body: { ...body, version: item.version } },
      silentErrors(),
    );
  };

  protected readonly savedMessage = (result: unknown): string => {
    const label = (result as AppointmentType).label;
    return this.isNew() ? this.text.created(label) : this.text.saved(label);
  };

  protected readonly fetchLatest: FormLatest = () =>
    this.api
      .invoke(settingsAppointmentTypesRetrieve, { id: this.id() }, silentErrors())
      .then((item) => ({
        label: item.label,
        default_duration: item.default_duration,
        color: item.color,
      }));

  protected onSaved(result: unknown): void {
    const item = result as AppointmentType;
    if (this.isNew()) {
      void this.router.navigateByUrl(recordUrl(TYPES_URL, item), { replaceUrl: true });
      return;
    }
    this.state.record.set(item);
    this.reset(item);
  }

  protected closeDialog(): void {
    if (!this.actionPending()) {
      this.pending.set(null);
    }
  }

  protected async confirm(): Promise<void> {
    const action = this.pending();
    const item = this.state.record();
    if (!action || !item || this.actionPending()) {
      return;
    }
    this.actionPending.set(true);
    try {
      const updated = await this.api.invoke(
        settingsAppointmentTypesPartialUpdate,
        { id: item.id, body: { is_active: action === 'active', version: item.version } },
        silentErrors(),
      );
      this.state.record.set(updated);
      if (!this.form.dirty) {
        this.reset(updated);
      }
      this.notifications.success(this.text.statusAction[action].done(item.label));
    } catch (error: unknown) {
      const apiError = asApiError(error);
      if (apiError.status !== 401) {
        this.notifications.error(apiError.message);
        if (apiError.code === 'stale_version') {
          void this.load();
        }
      }
    } finally {
      this.actionPending.set(false);
      this.pending.set(null);
    }
  }
}
