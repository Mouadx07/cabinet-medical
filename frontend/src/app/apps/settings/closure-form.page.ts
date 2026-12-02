import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { Router } from '@angular/router';

import {
  Api,
  settingsClosuresCancel,
  settingsClosuresCreate,
  settingsClosuresPartialUpdate,
  settingsClosuresRetrieve,
  settingsDoctorsList,
} from '../../core/api';
import { Closure } from '../../core/api/models/closure';
import { CLOSURE_KIND_ENUM } from '../../core/api/models/closure-kind-enum-array';
import { ClosureKindEnum } from '../../core/api/models/closure-kind-enum';
import { Doctor } from '../../core/api/models/doctor';
import { asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import {
  DANGER_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../ui/buttons/button-classes';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import { FormField, INPUT_CLASS, controlError, describedBy } from '../../ui/forms/form-field';
import { FORM_COLUMNS_CLASS, FormLatest, FormView } from '../../ui/form-view/form-view';
import { CompareFields } from '../../ui/form-view/form-view.model';
import { HasUnsavedChanges } from '../../ui/form-view/unsaved-changes.guard';
import { StatusBadge } from '../../ui/status-badge/status-badge';
import { RecordBreadcrumb } from './record-breadcrumb';
import {
  CLOSURES_URL,
  CLOSURE_KINDS,
  CLOSURE_STATUSES,
  closureStatus,
  recordUrl,
} from './settings.model';
import { allPages, recordState } from './settings-state';

type FieldName = 'kind' | 'reason' | 'start_date' | 'end_date' | 'doctor';

const ESTIMATED_MARK = '(date prévisionnelle)';

/** « Au » never before « Du » (§11 Fermeture). */
function endNotBeforeStart(control: AbstractControl): ValidationErrors | null {
  const start = control.parent?.get('start_date')?.value as string | undefined;
  const end = control.value as string;
  return start && end && end < start
    ? { endBeforeStart: fr.pages.settings.closures.endBeforeStart }
    : null;
}

/** EF-60 « congés par médecin »: a leave names its doctor. */
function leaveNeedsDoctor(control: AbstractControl): ValidationErrors | null {
  const kind = control.parent?.get('kind')?.value as string | undefined;
  return kind === 'leave' && !control.value
    ? { leaveNeedsDoctor: fr.pages.settings.closures.leaveNeedsDoctor }
    : null;
}

/**
 * One holiday, clinic closure or doctor's leave (EF-60, §11 Fermeture). Without a doctor it
 * closes the whole clinic. Version-checked (RG-26); cancelled instead of deleted (RG-27) —
 * a cancelled closure is shown read only.
 */
@Component({
  selector: 'mc-closure-form-page',
  imports: [FormField, FormView, ModalDialog, ReactiveFormsModule, RecordBreadcrumb, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col gap-4 px-5 py-5' },
  template: `
    <mc-record-breadcrumb [listUrl]="listUrl" [listLabel]="menus.closures" [current]="name()" />
    <mc-form-view
      [form]="form"
      [save]="save"
      [recordName]="name()"
      [editable]="editable()"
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
      @if (state.record()?.is_active) {
        <div formActions class="contents">
          <button
            type="button"
            data-testid="closure-cancel"
            [class]="secondaryClass"
            (click)="confirmOpen.set(true)"
          >
            {{ text.cancelAction }}
          </button>
        </div>
      }
      @if (state.record(); as closure) {
        <mc-status-badge
          formStatus
          [label]="statuses[status(closure)].label"
          [tone]="statuses[status(closure)].tone"
        />
      }
      <div class="flex flex-col gap-1">
        <h1
          class="font-display text-24 font-extrabold tracking-tight"
          data-testid="closure-heading"
        >
          {{ name() }}
        </h1>
        @if (state.record(); as closure) {
          @if (!closure.is_active) {
            <p class="text-13 text-text-muted" data-testid="closure-cancelled">
              {{ text.cancelledLine }}
            </p>
          }
        }
        @if (estimated()) {
          <p class="text-13 font-medium text-warning" data-testid="closure-estimated">
            {{ text.estimatedHint }}
          </p>
        }
      </div>
      <div [class]="columnsClass">
        <mc-form-field fieldId="closure-kind" [label]="labels.kind" [error]="error('kind')">
          <select
            id="closure-kind"
            [class]="inputClass"
            [formControl]="form.controls.kind"
            [attr.aria-invalid]="!!error('kind')"
            [attr.aria-describedby]="describedBy('closure-kind', false, error('kind'))"
          >
            <option value="" disabled>{{ text.chooseKind }}</option>
            @for (kind of kinds; track kind) {
              <option [value]="kind">{{ kindLabels[kind].label }}</option>
            }
          </select>
        </mc-form-field>
        <mc-form-field fieldId="closure-reason" [label]="labels.reason" [error]="error('reason')">
          <input
            id="closure-reason"
            type="text"
            autocomplete="off"
            [class]="inputClass"
            [formControl]="form.controls.reason"
            [attr.aria-invalid]="!!error('reason')"
            [attr.aria-describedby]="describedBy('closure-reason', false, error('reason'))"
          />
        </mc-form-field>
        @for (field of dateFields; track field) {
          <mc-form-field
            [fieldId]="'closure-' + field"
            [label]="labels[field]"
            [error]="error(field)"
          >
            <input
              type="date"
              [id]="'closure-' + field"
              [class]="inputClass"
              [formControl]="form.controls[field]"
              [attr.aria-invalid]="!!error(field)"
              [attr.aria-describedby]="describedBy('closure-' + field, false, error(field))"
            />
          </mc-form-field>
        }
        <mc-form-field
          fieldId="closure-doctor"
          [label]="labels.doctor"
          [hint]="doctorsError() ? text.doctorsLoadError : doctorHint()"
          [error]="error('doctor')"
        >
          <select
            id="closure-doctor"
            [class]="inputClass"
            [formControl]="form.controls.doctor"
            [attr.aria-invalid]="!!error('doctor')"
            [attr.aria-describedby]="describedBy('closure-doctor', true, error('doctor'))"
          >
            <option value="">{{ text.wholeClinic }}</option>
            @for (doctor of doctors(); track doctor.id) {
              <option [value]="doctor.id">{{ doctor.full_name }}</option>
            }
          </select>
        </mc-form-field>
      </div>
    </mc-form-view>

    <mc-modal-dialog
      [open]="confirmOpen()"
      [heading]="text.cancelHeading(name())"
      dialogRole="alertdialog"
      [dismissible]="!actionPending()"
      (dismissed)="closeDialog()"
    >
      <p body data-testid="action-body">{{ text.cancelBody(name()) }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          cdkFocusInitial
          data-testid="action-cancel"
          [class]="secondaryClass"
          [disabled]="actionPending()"
          (click)="closeDialog()"
        >
          {{ text.keep }}
        </button>
        <button
          type="button"
          data-testid="action-confirm"
          [class]="dangerClass"
          [disabled]="actionPending()"
          (click)="cancelClosure()"
        >
          @if (actionPending()) {
            <span [class]="spinnerClass" aria-hidden="true"></span>{{ common.pending }}
          } @else {
            {{ text.cancelAction }}
          }
        </button>
      </div>
    </mc-modal-dialog>
  `,
})
export class ClosureFormPage implements HasUnsavedChanges {
  /** Route parameter: a closure id, or `new`. */
  readonly id = input.required<string>();

  protected readonly text = fr.pages.settings.closures;
  protected readonly common = fr.pages.settings;
  protected readonly menus = fr.pages.settings.menus;
  protected readonly labels = this.text.fields;
  protected readonly listUrl = CLOSURES_URL;
  protected readonly kinds = CLOSURE_KIND_ENUM;
  protected readonly kindLabels = CLOSURE_KINDS;
  protected readonly statuses = CLOSURE_STATUSES;
  protected readonly status = closureStatus;
  protected readonly dateFields = ['start_date', 'end_date'] as const;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly columnsClass = FORM_COLUMNS_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly compareFields: CompareFields = {
    kind: {
      label: this.labels.kind,
      format: (value) => CLOSURE_KINDS[value as ClosureKindEnum]?.label ?? '',
    },
    reason: this.labels.reason,
    start_date: this.labels.start_date,
    end_date: this.labels.end_date,
  };

  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);
  private readonly view = viewChild.required(FormView);
  protected readonly state = recordState<Closure>();

  protected readonly isNew = computed(() => this.id() === 'new');
  protected readonly name = computed(() => this.state.record()?.reason ?? this.text.newTitle);
  protected readonly editable = computed(() => this.state.record()?.is_active ?? true);
  protected readonly estimated = computed(
    () => this.state.record()?.reason.includes(ESTIMATED_MARK) ?? false,
  );

  protected readonly doctors = signal<readonly Doctor[]>([]);
  protected readonly doctorsError = signal(false);
  private readonly kind = signal<string>('');
  protected readonly doctorHint = computed(() =>
    this.kind() === 'leave' ? this.text.leaveDoctorHint : this.text.doctorHint,
  );

  protected readonly form = inject(FormBuilder).nonNullable.group({
    kind: ['' as ClosureKindEnum | '', Validators.required],
    reason: ['', [Validators.required, Validators.maxLength(150)]],
    start_date: ['', Validators.required],
    end_date: ['', [Validators.required, endNotBeforeStart]],
    doctor: ['', leaveNeedsDoctor],
  });

  protected readonly confirmOpen = signal(false);
  protected readonly actionPending = signal(false);

  constructor() {
    const destroyRef = inject(DestroyRef);
    // The cross-field rules re-run when the field they read changes.
    this.form.controls.start_date.valueChanges
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe(() => this.form.controls.end_date.updateValueAndValidity());
    this.form.controls.kind.valueChanges.pipe(takeUntilDestroyed(destroyRef)).subscribe((kind) => {
      this.kind.set(kind);
      this.form.controls.doctor.updateValueAndValidity();
    });
    void this.loadDoctors();
    effect(() => {
      this.id();
      untracked(() => void this.load());
    });
  }

  canLeave(): boolean | Promise<boolean> {
    return this.view().canLeave();
  }

  protected error(name: FieldName): string | null {
    return controlError(this.form.controls[name]);
  }

  private async loadDoctors(): Promise<void> {
    try {
      this.doctors.set(
        await allPages((page) => this.api.invoke(settingsDoctorsList, { page }, silentErrors())),
      );
    } catch {
      this.doctorsError.set(true);
    }
  }

  load(): Promise<void> {
    if (this.isNew()) {
      return Promise.resolve();
    }
    return this.state.load(
      () => this.api.invoke(settingsClosuresRetrieve, { id: this.id() }, silentErrors()),
      (closure) => this.reset(closure),
    );
  }

  private reset(closure: Closure): void {
    this.form.reset({
      kind: closure.kind,
      reason: closure.reason,
      start_date: closure.start_date,
      end_date: closure.end_date,
      doctor: closure.doctor ?? '',
    });
    if (closure.is_active) {
      this.form.enable({ emitEvent: false });
    } else {
      this.form.disable({ emitEvent: false });
    }
  }

  protected readonly save = (value: ReturnType<typeof this.form.getRawValue>) => {
    const body = {
      kind: value.kind as ClosureKindEnum,
      reason: value.reason,
      start_date: value.start_date,
      end_date: value.end_date,
      doctor: value.doctor || null,
    };
    const closure = this.state.record();
    if (!closure) {
      return this.api.invoke(settingsClosuresCreate, { body }, silentErrors());
    }
    return this.api.invoke(
      settingsClosuresPartialUpdate,
      { id: closure.id, body: { ...body, version: closure.version } },
      silentErrors(),
    );
  };

  protected readonly savedMessage = (result: unknown): string => {
    const reason = (result as Closure).reason;
    return this.isNew() ? this.text.created(reason) : this.text.saved(reason);
  };

  protected readonly fetchLatest: FormLatest = () =>
    this.api
      .invoke(settingsClosuresRetrieve, { id: this.id() }, silentErrors())
      .then((closure) => ({
        kind: closure.kind,
        reason: closure.reason,
        start_date: closure.start_date,
        end_date: closure.end_date,
      }));

  protected onSaved(result: unknown): void {
    const closure = result as Closure;
    if (this.isNew()) {
      void this.router.navigateByUrl(recordUrl(CLOSURES_URL, closure), { replaceUrl: true });
      return;
    }
    this.state.record.set(closure);
    this.reset(closure);
  }

  protected closeDialog(): void {
    if (!this.actionPending()) {
      this.confirmOpen.set(false);
    }
  }

  protected async cancelClosure(): Promise<void> {
    const closure = this.state.record();
    if (!closure || this.actionPending()) {
      return;
    }
    this.actionPending.set(true);
    try {
      const updated = await this.api.invoke(
        settingsClosuresCancel,
        { id: closure.id, body: { version: closure.version } },
        silentErrors(),
      );
      this.state.record.set(updated);
      this.reset(updated);
      this.notifications.success(this.text.cancelled(updated.reason));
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
      this.confirmOpen.set(false);
    }
  }
}
