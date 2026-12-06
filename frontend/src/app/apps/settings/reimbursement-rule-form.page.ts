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
  settingsActsList,
  settingsReimbursementRulesCreate,
  settingsReimbursementRulesPartialUpdate,
  settingsReimbursementRulesRetrieve,
} from '../../core/api';
import { Act } from '../../core/api/models/act';
import { OrganismEnum } from '../../core/api/models/organism-enum';
import { ReimbursementRule } from '../../core/api/models/reimbursement-rule';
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
import { formatMoney, formatPercent } from '../../ui/format/format';
import { FormField, INPUT_CLASS, controlError, describedBy } from '../../ui/forms/form-field';
import { FORM_COLUMNS_CLASS, FormLatest, FormView } from '../../ui/form-view/form-view';
import { CompareFields } from '../../ui/form-view/form-view.model';
import { StatusControl } from '../../ui/form-view/status-control';
import { HasUnsavedChanges } from '../../ui/form-view/unsaved-changes.guard';
import { RecordBreadcrumb } from './record-breadcrumb';
import {
  ACTIVE_OPTIONS,
  ActiveStatus,
  DECIMAL_PATTERN,
  RATE_PATTERN,
  RULES_URL,
  RULE_ORGANISMS,
  actName,
  activeStatus,
  organismLabel,
  recordUrl,
  ruleName,
  toApiDecimal,
  toInputDecimal,
} from './settings.model';
import { allPages, recordState } from './settings-state';

type AmountField = 'base' | 'rate' | 'ald_rate';
type FieldName = 'act' | 'organism' | AmountField;

/**
 * One AMO reimbursement rule (EF-64, D-60): act, organism, base (MAD), rate and ALD rate (%),
 * and the « À vérifier auprès de l'ANAM » flag of the default values. `/remboursements/new`
 * creates it; an existing rule is edited (RG-26), deactivated or reactivated from the status
 * control (never deleted, RG-27), each action confirmed by a dialog naming the rule.
 */
@Component({
  selector: 'mc-reimbursement-rule-form-page',
  imports: [FormField, FormView, ModalDialog, ReactiveFormsModule, RecordBreadcrumb, StatusControl],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col gap-4 px-5 py-5' },
  template: `
    <mc-record-breadcrumb [listUrl]="listUrl" [listLabel]="menus.rules" [current]="name()" />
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
      @if (state.record(); as rule) {
        <mc-status-control
          formStatus
          [label]="common.statusLabel"
          [options]="statusOptions"
          [value]="status(rule)"
          [allowed]="[status(rule) === 'active' ? 'inactive' : 'active']"
          [pending]="actionPending()"
          (statusChange)="pending.set($any($event))"
        />
      }
      <h1 class="font-display text-24 font-extrabold tracking-tight" data-testid="rule-heading">
        {{ name() }}
      </h1>
      @if (form.controls.to_verify.value) {
        <p
          class="rounded-control bg-warning-tint px-3 py-2 text-sm text-text"
          data-testid="rule-to-verify"
        >
          {{ text.toVerifyBanner }}
        </p>
      }
      <div [class]="columnsClass">
        <mc-form-field
          fieldId="rule-act"
          [label]="labels.act"
          [hint]="actsError() ? text.actsLoadError : null"
          [error]="error('act')"
        >
          <select
            id="rule-act"
            [class]="inputClass"
            [formControl]="form.controls.act"
            [attr.aria-invalid]="!!error('act')"
            [attr.aria-describedby]="describedBy('rule-act', actsError(), error('act'))"
          >
            <option value="">{{ text.chooseAct }}</option>
            @for (act of actOptions(); track act.id) {
              <option [value]="act.id">{{ actLabel(act) }}</option>
            }
          </select>
        </mc-form-field>
        <mc-form-field
          fieldId="rule-organism"
          [label]="labels.organism"
          [error]="error('organism')"
        >
          <select
            id="rule-organism"
            [class]="inputClass"
            [formControl]="form.controls.organism"
            [attr.aria-invalid]="!!error('organism')"
            [attr.aria-describedby]="describedBy('rule-organism', false, error('organism'))"
          >
            <option value="">{{ text.chooseOrganism }}</option>
            @for (organism of organisms; track organism) {
              <option [value]="organism">{{ organismLabel(organism) }}</option>
            }
          </select>
        </mc-form-field>
        @for (field of amountFields; track field.name) {
          <mc-form-field
            [fieldId]="'rule-' + field.name"
            [label]="labels[field.name]"
            [hint]="field.hint"
            [error]="error(field.name)"
          >
            <input
              [id]="'rule-' + field.name"
              type="text"
              inputmode="decimal"
              autocomplete="off"
              [class]="inputClass"
              [formControl]="form.controls[field.name]"
              [attr.aria-invalid]="!!error(field.name)"
              [attr.aria-describedby]="describedBy('rule-' + field.name, true, error(field.name))"
            />
          </mc-form-field>
        }
        <div class="flex flex-col gap-1">
          <label class="inline-flex items-center gap-2 pt-7 text-sm text-text">
            <input
              type="checkbox"
              class="size-4 accent-primary"
              data-testid="rule-to-verify-input"
              aria-describedby="rule-to-verify-hint"
              [formControl]="form.controls.to_verify"
            />
            {{ labels.to_verify }}
          </label>
          <p id="rule-to-verify-hint" class="text-12 text-text-muted">{{ text.toVerifyHint }}</p>
        </div>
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
export class ReimbursementRuleFormPage implements HasUnsavedChanges {
  /** Route parameter: a rule id, or `new`. */
  readonly id = input.required<string>();

  protected readonly text = fr.pages.settings.rules;
  protected readonly common = fr.pages.settings;
  protected readonly menus = fr.pages.settings.menus;
  protected readonly labels = this.text.fields;
  protected readonly listUrl = RULES_URL;
  protected readonly statusOptions = ACTIVE_OPTIONS;
  protected readonly status = activeStatus;
  protected readonly organisms = RULE_ORGANISMS;
  protected readonly organismLabel = organismLabel;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly columnsClass = FORM_COLUMNS_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly amountFields: readonly { name: AmountField; hint: string }[] = [
    { name: 'base', hint: this.text.baseHint },
    { name: 'rate', hint: this.text.rateHint },
    { name: 'ald_rate', hint: this.text.aldRateHint },
  ];
  protected readonly compareFields: CompareFields = {
    act: { label: this.labels.act, format: (id) => this.actLabelById(String(id)) },
    organism: { label: this.labels.organism, format: (v) => organismLabel(v as OrganismEnum) },
    base: { label: this.labels.base, format: (v) => formatMoney(toApiDecimal(String(v))) },
    rate: { label: this.labels.rate, format: (v) => formatPercent(toApiDecimal(String(v))) },
    ald_rate: {
      label: this.labels.ald_rate,
      format: (v) => formatPercent(toApiDecimal(String(v))),
    },
    to_verify: this.labels.to_verify,
  };

  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);
  private readonly view = viewChild.required(FormView);
  protected readonly state = recordState<ReimbursementRule>();

  private readonly acts = signal<readonly Act[]>([]);
  protected readonly actsError = signal(false);
  /** Active acts, plus the rule's act even if it was deactivated since. */
  protected readonly actOptions = computed(() => {
    const current = this.state.record()?.act;
    return this.acts().filter((act) => act.is_active || act.id === current);
  });

  protected readonly isNew = computed(() => this.id() === 'new');
  protected readonly name = computed(() => {
    const rule = this.state.record();
    return rule ? ruleName(rule) : this.text.newTitle;
  });

  protected readonly form = inject(FormBuilder).nonNullable.group({
    act: ['', Validators.required],
    organism: ['' as OrganismEnum | '', Validators.required],
    base: ['', [Validators.required, Validators.pattern(DECIMAL_PATTERN)]],
    rate: ['', [Validators.required, Validators.pattern(RATE_PATTERN)]],
    ald_rate: ['', [Validators.required, Validators.pattern(RATE_PATTERN)]],
    to_verify: [false],
  });

  protected readonly pending = signal<ActiveStatus | null>(null);
  protected readonly actionPending = signal(false);
  protected readonly dialog = computed(() => {
    const action = this.pending();
    if (!action) return { heading: '', body: '', confirm: '' };
    const name = this.name();
    const texts = this.text.statusAction[action];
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

  protected actLabel(act: Act): string {
    return `${actName(act)} (${formatMoney(act.price)})`;
  }

  private actLabelById(id: string): string {
    const act = this.acts().find((item) => item.id === id);
    return act ? actName(act) : id;
  }

  protected error(name: FieldName): string | null {
    const control = this.form.controls[name];
    if (control.touched && control.errors?.['pattern']) {
      return name === 'base' ? fr.pages.settings.acts.priceError : this.text.rateError;
    }
    return controlError(control);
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
      () => this.api.invoke(settingsReimbursementRulesRetrieve, { id: this.id() }, silentErrors()),
      (rule) => this.reset(rule),
    );
  }

  private formValue(rule: ReimbursementRule) {
    return {
      act: rule.act,
      organism: rule.organism,
      base: toInputDecimal(rule.base),
      rate: toInputDecimal(rule.rate),
      ald_rate: toInputDecimal(rule.ald_rate),
      to_verify: rule.to_verify,
    };
  }

  private reset(rule: ReimbursementRule): void {
    this.form.reset(this.formValue(rule));
  }

  protected readonly save = (value: ReturnType<typeof this.form.getRawValue>) => {
    const body = {
      act: value.act,
      organism: value.organism as OrganismEnum,
      base: toApiDecimal(value.base),
      rate: toApiDecimal(value.rate),
      ald_rate: toApiDecimal(value.ald_rate),
      to_verify: value.to_verify,
    };
    const rule = this.state.record();
    if (!rule) {
      return this.api.invoke(settingsReimbursementRulesCreate, { body }, silentErrors());
    }
    return this.api.invoke(
      settingsReimbursementRulesPartialUpdate,
      { id: rule.id, body: { ...body, version: rule.version } },
      silentErrors(),
    );
  };

  protected readonly savedMessage = (result: unknown): string => {
    const name = ruleName(result as ReimbursementRule);
    return this.isNew() ? this.text.created(name) : this.text.saved(name);
  };

  protected readonly fetchLatest: FormLatest = () =>
    this.api
      .invoke(settingsReimbursementRulesRetrieve, { id: this.id() }, silentErrors())
      .then((rule) => this.formValue(rule));

  protected onSaved(result: unknown): void {
    const rule = result as ReimbursementRule;
    if (this.isNew()) {
      void this.router.navigateByUrl(recordUrl(RULES_URL, rule), { replaceUrl: true });
      return;
    }
    this.state.record.set(rule);
    this.reset(rule);
  }

  protected closeDialog(): void {
    if (!this.actionPending()) {
      this.pending.set(null);
    }
  }

  protected async confirm(): Promise<void> {
    const action = this.pending();
    const rule = this.state.record();
    if (!action || !rule || this.actionPending()) {
      return;
    }
    const name = ruleName(rule);
    this.actionPending.set(true);
    try {
      const updated = await this.api.invoke(
        settingsReimbursementRulesPartialUpdate,
        { id: rule.id, body: { is_active: action === 'active', version: rule.version } },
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
        // Stale version (RG-26): the server's sentence, then the latest version.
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
