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
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';

import {
  Api,
  settingsActsCreate,
  settingsActsDestroy,
  settingsActsPartialUpdate,
  settingsActsRetrieve,
} from '../../core/api';
import { Act } from '../../core/api/models/act';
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
  ACTS_URL,
  ActiveStatus,
  DECIMAL_PATTERN,
  actName,
  activeStatus,
  recordUrl,
  toApiDecimal,
  toInputDecimal,
} from './settings.model';
import { recordState } from './settings-state';

type FieldName = 'code' | 'label' | 'price';
type PendingAction = ActiveStatus | 'delete';

/**
 * One act of the catalog (EF-45). `/apps/settings/actes/new` creates it; an existing act is
 * edited (RG-26), deactivated or reactivated from the status control, or deleted — the
 * server refuses the deletion of an act already used (409 `act_in_use`): it is deactivated
 * instead. Every action is confirmed by a dialog naming the act.
 */
@Component({
  selector: 'mc-act-form-page',
  imports: [FormField, FormView, ModalDialog, ReactiveFormsModule, RecordBreadcrumb, StatusControl],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col gap-4 px-5 py-5' },
  template: `
    <mc-record-breadcrumb [listUrl]="listUrl" [listLabel]="menus.acts" [current]="name()" />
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
      @if (state.record()) {
        <div formActions class="contents">
          <button
            type="button"
            data-testid="act-delete"
            [class]="secondaryClass"
            (click)="pending.set('delete')"
          >
            {{ text.deleteAction }}
          </button>
        </div>
      }
      @if (state.record(); as act) {
        <mc-status-control
          formStatus
          [label]="common.statusLabel"
          [options]="statusOptions"
          [value]="status(act)"
          [allowed]="[status(act) === 'active' ? 'inactive' : 'active']"
          [pending]="actionPending()"
          (statusChange)="pending.set($any($event))"
        />
      }
      <h1 class="font-display text-24 font-extrabold tracking-tight" data-testid="act-heading">
        {{ name() }}
      </h1>
      <div [class]="columnsClass">
        @for (field of fields; track field.name) {
          <mc-form-field
            [fieldId]="'act-' + field.name"
            [label]="labels[field.name]"
            [hint]="field.hint"
            [error]="error(field.name)"
          >
            <input
              [id]="'act-' + field.name"
              type="text"
              [attr.inputmode]="field.name === 'price' ? 'decimal' : null"
              autocomplete="off"
              [class]="inputClass"
              [formControl]="form.controls[field.name]"
              [attr.aria-invalid]="!!error(field.name)"
              [attr.aria-describedby]="
                describedBy('act-' + field.name, !!field.hint, error(field.name))
              "
            />
          </mc-form-field>
        }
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
export class ActFormPage implements HasUnsavedChanges {
  /** Route parameter: an act id, or `new`. */
  readonly id = input.required<string>();

  protected readonly text = fr.pages.settings.acts;
  protected readonly common = fr.pages.settings;
  protected readonly menus = fr.pages.settings.menus;
  protected readonly labels = this.text.fields;
  protected readonly listUrl = ACTS_URL;
  protected readonly statusOptions = ACTIVE_OPTIONS;
  protected readonly status = activeStatus;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly columnsClass = FORM_COLUMNS_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly fields: readonly { name: FieldName; hint: string | null }[] = [
    { name: 'code', hint: this.text.codeHint },
    { name: 'label', hint: null },
    { name: 'price', hint: this.text.priceHint },
  ];
  protected readonly compareFields: CompareFields = {
    code: this.labels.code,
    label: this.labels.label,
    price: this.labels.price,
  };

  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);
  private readonly view = viewChild.required(FormView);
  protected readonly state = recordState<Act>();

  protected readonly isNew = computed(() => this.id() === 'new');
  protected readonly name = computed(() => {
    const act = this.state.record();
    return act ? actName(act) : this.text.newTitle;
  });

  protected readonly form = inject(FormBuilder).nonNullable.group({
    code: ['', [Validators.required, Validators.maxLength(20)]],
    label: ['', [Validators.required, Validators.maxLength(150)]],
    price: ['', [Validators.required, Validators.pattern(DECIMAL_PATTERN)]],
  });

  protected readonly pending = signal<PendingAction | null>(null);
  protected readonly actionPending = signal(false);
  protected readonly dialog = computed(() => {
    const action = this.pending();
    const name = this.name();
    if (action === 'delete') {
      return {
        heading: this.text.deleteHeading(name),
        body: this.text.deleteBody(name),
        confirm: this.text.deleteAction,
      };
    }
    if (action) {
      const texts = this.text.statusAction[action];
      return { heading: texts.heading(name), body: texts.body(name), confirm: texts.confirm };
    }
    return { heading: '', body: '', confirm: '' };
  });

  constructor() {
    effect(() => {
      this.id();
      untracked(() => void this.load());
    });
  }

  canLeave(): boolean | Promise<boolean> {
    return this.view().canLeave();
  }

  protected error(name: FieldName): string | null {
    const control = this.form.controls[name];
    if (name === 'price' && control.touched && control.errors?.['pattern']) {
      return this.text.priceError;
    }
    return controlError(control);
  }

  load(): Promise<void> {
    if (this.isNew()) {
      return Promise.resolve();
    }
    return this.state.load(
      () => this.api.invoke(settingsActsRetrieve, { id: this.id() }, silentErrors()),
      (act) => this.reset(act),
    );
  }

  private reset(act: Act): void {
    this.form.reset({ code: act.code, label: act.label, price: toInputDecimal(act.price) });
  }

  protected readonly save = (value: ReturnType<typeof this.form.getRawValue>) => {
    const body = { code: value.code, label: value.label, price: toApiDecimal(value.price) };
    const act = this.state.record();
    if (!act) {
      return this.api.invoke(settingsActsCreate, { body }, silentErrors());
    }
    return this.api.invoke(
      settingsActsPartialUpdate,
      { id: act.id, body: { ...body, version: act.version } },
      silentErrors(),
    );
  };

  protected readonly savedMessage = (result: unknown): string => {
    const name = actName(result as Act);
    return this.isNew() ? this.text.created(name) : this.text.saved(name);
  };

  protected readonly fetchLatest: FormLatest = () =>
    this.api.invoke(settingsActsRetrieve, { id: this.id() }, silentErrors()).then((act) => ({
      code: act.code,
      label: act.label,
      price: toInputDecimal(act.price),
    }));

  protected onSaved(result: unknown): void {
    const act = result as Act;
    if (this.isNew()) {
      void this.router.navigateByUrl(recordUrl(ACTS_URL, act), { replaceUrl: true });
      return;
    }
    this.state.record.set(act);
    this.reset(act);
  }

  protected closeDialog(): void {
    if (!this.actionPending()) {
      this.pending.set(null);
    }
  }

  protected async confirm(): Promise<void> {
    const action = this.pending();
    const act = this.state.record();
    if (!action || !act || this.actionPending()) {
      return;
    }
    const name = actName(act);
    this.actionPending.set(true);
    try {
      if (action === 'delete') {
        await this.api.invoke(settingsActsDestroy, { id: act.id }, silentErrors());
        this.form.markAsPristine();
        this.notifications.success(this.text.deleted(name));
        void this.router.navigateByUrl(ACTS_URL);
        return;
      }
      const updated = await this.api.invoke(
        settingsActsPartialUpdate,
        { id: act.id, body: { is_active: action === 'active', version: act.version } },
        silentErrors(),
      );
      this.state.record.set(updated);
      if (!this.form.dirty) {
        this.reset(updated);
      }
      this.notifications.success(this.text.statusAction[action].done(name));
    } catch (error: unknown) {
      const apiError = asApiError(error);
      if (apiError.status !== 401) {
        // 409 act_in_use (EF-45) or stale version (RG-26): the server's sentence.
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
