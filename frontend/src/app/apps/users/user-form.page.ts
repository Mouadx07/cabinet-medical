import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

import {
  Api,
  usersCreate,
  usersDeactivateCreate,
  usersPartialUpdate,
  usersReactivateCreate,
  usersRetrieve,
  usersRolesCreate,
  usersUnlockCreate,
} from '../../core/api';
import { ApiFnRequired } from '../../core/api/api';
import { RoleEnum } from '../../core/api/models/role-enum';
import { User } from '../../core/api/models/user';
import { VersionRequest } from '../../core/api/models/version-request';
import { UserStatusEnum } from '../../core/api/models/user-status-enum';
import { AuthService } from '../../core/auth/auth.service';
import { rolesLabel } from '../../core/auth/roles';
import { asApiError } from '../../core/http/api-error';
import { silentErrors } from '../../core/http/http-context';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import {
  DANGER_BUTTON_CLASS,
  LINK_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../ui/buttons/button-classes';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import { CheckboxGroup } from '../../ui/forms/checkbox-group';
import { FormField, INPUT_CLASS, controlError, describedBy } from '../../ui/forms/form-field';
import { PasswordInput } from '../../ui/forms/password-input';
import { FORM_COLUMNS_CLASS, FormLatest, FormView } from '../../ui/form-view/form-view';
import { CompareFields } from '../../ui/form-view/form-view.model';
import { StatusControl } from '../../ui/form-view/status-control';
import { HasUnsavedChanges } from '../../ui/form-view/unsaved-changes.guard';
import {
  AccountAction,
  ROLE_OPTIONS,
  STATUS_OPTIONS,
  USERS_URL,
  actionFor,
  allowedStatuses,
  blockedRole,
  sameRoles,
  userUrl,
} from './users.model';

/** Minimum length of the temporary password (RG-03); the server checks the full policy. */
const PASSWORD_MIN_LENGTH = 12;

type IdentityField = 'last_name' | 'first_name' | 'email' | 'phone';
type FieldName = IdentityField | 'roles' | 'password';

interface UserFormValue {
  last_name: string;
  first_name: string;
  email: string;
  phone: string;
  roles: RoleEnum[];
  password: string;
}

const ACTION_CALLS: Readonly<
  Record<AccountAction, ApiFnRequired<{ id: string; body: VersionRequest }, User>>
> = {
  deactivate: usersDeactivateCreate,
  reactivate: usersReactivateCreate,
  unlock: usersUnlockCreate,
};

/**
 * Account form of the administrator. `/apps/users/new` creates an account with a temporary
 * password typed by the administrator, to change at first sign-in (EF-08, D-39);
 * `/apps/users/<id>` edits the identity (RG-26 version check), changes the roles (EF-10, D-69),
 * deactivates, reactivates or unlocks the account (EF-09, RG-01, RG-02, D-40), each after
 * a confirmation naming the user. One's own account can be neither deactivated nor given
 * other roles (RG-04, D-14); the server also refuses it for the last active administrator or
 * Responsable.
 */
@Component({
  selector: 'mc-user-form-page',
  imports: [
    CheckboxGroup,
    FormField,
    FormView,
    ModalDialog,
    PasswordInput,
    ReactiveFormsModule,
    RouterLink,
    StatusControl,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col gap-4 px-5 py-5' },
  template: `
    <nav [attr.aria-label]="text.breadcrumb" class="mx-auto w-full max-w-[1100px] text-sm">
      <ol class="flex flex-wrap items-center gap-2 text-text-muted">
        <li>
          <a [routerLink]="usersUrl" [class]="linkClass">{{ appLabel }}</a>
        </li>
        <li aria-hidden="true">/</li>
        <li
          aria-current="page"
          class="min-w-0 font-semibold text-text wrap-anywhere"
          data-testid="breadcrumb-current"
        >
          {{ recordName() }}
        </li>
      </ol>
    </nav>

    <mc-form-view
      [form]="form"
      [save]="save"
      [recordName]="recordName()"
      [saveLabel]="isNew() ? text.createSave : text.save"
      [pendingLabel]="isNew() ? text.creating : text.saving"
      [savedMessage]="savedMessage"
      [loading]="loading()"
      [error]="loadError()"
      [errorTitle]="text.loadErrorOne"
      [compareFields]="isNew() ? null : compareFields"
      [fetchLatest]="isNew() ? null : fetchLatest"
      (saved)="onSaved($event)"
      (reload)="load(true)"
      (retry)="load(true)"
    >
      @if (record(); as user) {
        <div formActions class="contents">
          @if (!self()) {
            <button
              type="button"
              data-testid="change-roles"
              [class]="secondaryClass"
              (click)="openRoles()"
            >
              {{ text.changeRoles }}
            </button>
          }
          @if (user.status === 'locked') {
            <button
              type="button"
              data-testid="action-unlock"
              [class]="secondaryClass"
              (click)="ask('unlock')"
            >
              {{ text.actions.unlock }}
            </button>
          }
          @if (user.status === 'inactive') {
            <button
              type="button"
              data-testid="action-reactivate"
              [class]="secondaryClass"
              (click)="ask('reactivate')"
            >
              {{ text.actions.reactivate }}
            </button>
          } @else if (!self()) {
            <button
              type="button"
              data-testid="action-deactivate"
              [class]="secondaryClass"
              (click)="ask('deactivate')"
            >
              {{ text.actions.deactivate }}
            </button>
          }
        </div>
      }
      @if (record(); as user) {
        <mc-status-control
          formStatus
          [label]="text.statusLabel"
          [options]="statusOptions"
          [value]="user.status"
          [allowed]="allowed()"
          [pending]="actionPending()"
          (statusChange)="onStatusChange($event)"
        />
      }

      <div class="flex flex-col gap-1">
        <h1 class="font-display text-24 font-extrabold tracking-tight" data-testid="user-heading">
          {{ recordName() }}
        </h1>
        @if (record(); as user) {
          <p class="text-13 text-text-muted" data-testid="user-role">
            {{ text.roleLine(rolesLabel(user.roles), user.roles.length) }}
            @if (user.must_change_password) {
              · {{ text.mustChangePassword }}
            }
          </p>
          @if (self()) {
            <p class="text-13 text-text-muted" data-testid="self-hint">{{ text.selfHint }}</p>
          }
        } @else {
          <p class="text-13 text-text-muted">{{ text.createIntro }}</p>
        }
      </div>

      <div [class]="columnsClass">
        @for (field of identityFields; track field.name) {
          <mc-form-field
            [fieldId]="'user-' + field.name"
            [label]="field.label"
            [hint]="field.hint"
            [error]="error(field.name)"
          >
            <input
              [id]="'user-' + field.name"
              [type]="field.type"
              [attr.autocomplete]="field.autocomplete"
              [class]="inputClass"
              [formControl]="form.controls[field.name]"
              [attr.aria-invalid]="!!error(field.name)"
              [attr.aria-describedby]="
                describedBy('user-' + field.name, !!field.hint, error(field.name))
              "
            />
          </mc-form-field>
        }
        @if (isNew()) {
          <mc-checkbox-group
            groupId="user-roles"
            [label]="text.fields.roles"
            [hint]="text.rolesHint"
            [error]="error('roles')"
            [options]="roleOptions"
            [blockedReason]="blockedRole"
            [formControl]="form.controls.roles"
          />
          <mc-form-field
            fieldId="user-password"
            [label]="text.fields.password"
            [hint]="passwordHint"
            [error]="error('password')"
          >
            <mc-password-input
              inputId="user-password"
              autocomplete="new-password"
              [control]="form.controls.password"
              [invalid]="!!error('password')"
              [describedBy]="describedBy('user-password', true, error('password'))"
            />
          </mc-form-field>
        }
      </div>
    </mc-form-view>

    <mc-modal-dialog
      [open]="pendingAction() !== null"
      [heading]="actionHeading()"
      dialogRole="alertdialog"
      [dismissible]="!actionPending()"
      (dismissed)="cancelAction()"
    >
      <p body data-testid="action-body">{{ actionBody() }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          cdkFocusInitial
          data-testid="action-cancel"
          [class]="secondaryClass"
          [disabled]="actionPending()"
          (click)="cancelAction()"
        >
          {{ text.cancel }}
        </button>
        <button
          type="button"
          data-testid="action-confirm"
          [class]="pendingAction() === 'deactivate' ? dangerClass : primaryClass"
          [disabled]="actionPending()"
          (click)="confirmAction()"
        >
          @if (actionPending()) {
            <span [class]="spinnerClass" aria-hidden="true"></span>{{ text.pending }}
          } @else {
            {{ actionLabel() }}
          }
        </button>
      </div>
    </mc-modal-dialog>

    <mc-modal-dialog
      [open]="rolesOpen()"
      [heading]="text.rolesHeading(recordName())"
      [dismissible]="!rolesPending()"
      (dismissed)="closeRoles()"
    >
      <p body>{{ text.rolesBody }}</p>
      <form novalidate class="flex flex-col gap-4" (submit)="confirmRoles($event)">
        <mc-checkbox-group
          groupId="user-new-roles"
          [label]="text.newRoles"
          [hint]="text.rolesHint"
          [options]="roleOptions"
          [blockedReason]="blockedRole"
          [formControl]="rolesControl"
        />
        <div class="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            data-testid="roles-cancel"
            [class]="secondaryClass"
            [disabled]="rolesPending()"
            (click)="closeRoles()"
          >
            {{ text.cancel }}
          </button>
          <button
            type="submit"
            data-testid="roles-confirm"
            [class]="primaryClass"
            [disabled]="rolesPending() || rolesUnchanged()"
          >
            @if (rolesPending()) {
              <span [class]="spinnerClass" aria-hidden="true"></span>{{ text.pending }}
            } @else {
              {{ text.changeRoles }}
            }
          </button>
        </div>
      </form>
    </mc-modal-dialog>
  `,
})
export class UserFormPage implements OnInit, HasUnsavedChanges {
  /** Route parameter (withComponentInputBinding); absent on `/apps/users/new`. */
  readonly id = input<string | undefined>(undefined);

  protected readonly text = fr.pages.users;
  protected readonly appLabel = fr.apps.users;
  protected readonly usersUrl = USERS_URL;
  protected readonly inputClass = INPUT_CLASS;
  protected readonly linkClass = LINK_CLASS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly columnsClass = FORM_COLUMNS_CLASS;
  protected readonly describedBy = describedBy;
  protected readonly roleOptions = ROLE_OPTIONS;
  protected readonly blockedRole = blockedRole;
  protected readonly statusOptions = STATUS_OPTIONS;
  protected readonly passwordHint = fr.validation.passwordPolicy;
  protected readonly rolesLabel = rolesLabel;

  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);
  private readonly auth = inject(AuthService);
  private readonly view = viewChild.required(FormView);

  private readonly labels = this.text.fields;
  protected readonly identityFields: readonly {
    name: IdentityField;
    label: string;
    type: string;
    autocomplete: string;
    hint: string | null;
  }[] = [
    {
      name: 'last_name',
      label: this.labels.last_name,
      type: 'text',
      autocomplete: 'off',
      hint: null,
    },
    {
      name: 'first_name',
      label: this.labels.first_name,
      type: 'text',
      autocomplete: 'off',
      hint: null,
    },
    { name: 'email', label: this.labels.email, type: 'email', autocomplete: 'off', hint: null },
    {
      name: 'phone',
      label: this.labels.phone,
      type: 'tel',
      autocomplete: 'off',
      hint: this.text.phoneHint,
    },
  ];
  protected readonly compareFields: CompareFields = {
    last_name: this.labels.last_name,
    first_name: this.labels.first_name,
    email: this.labels.email,
    phone: this.labels.phone,
  };

  protected readonly form = inject(FormBuilder).nonNullable.group({
    last_name: ['', Validators.required],
    first_name: ['', Validators.required],
    email: ['', [Validators.required, Validators.email]],
    phone: [''],
    roles: [[] as RoleEnum[], Validators.required],
    password: ['', [Validators.required, Validators.minLength(PASSWORD_MIN_LENGTH)]],
  });
  protected readonly rolesControl = new FormControl<RoleEnum[]>([], { nonNullable: true });

  protected readonly isNew = computed(() => !this.id());
  protected readonly record = signal<User | null>(null);
  protected readonly loading = signal(false);
  protected readonly loadError = signal(false);
  protected readonly self = computed(() => {
    const user = this.record();
    return !!user && user.id === this.auth.user()?.id;
  });
  protected readonly allowed = computed(() => {
    const user = this.record();
    return user ? allowedStatuses(user, this.self()) : [];
  });
  protected readonly recordName = computed(() => {
    const user = this.record();
    return user ? user.full_name || user.email : this.text.newUserTitle;
  });

  protected readonly pendingAction = signal<AccountAction | null>(null);
  protected readonly actionPending = signal(false);
  protected readonly actionHeading = computed(() => {
    const action = this.pendingAction();
    return action ? this.text.confirm[action].heading(this.recordName()) : '';
  });
  protected readonly actionBody = computed(() => {
    const action = this.pendingAction();
    return action ? this.text.confirm[action].body(this.recordName()) : '';
  });
  protected readonly actionLabel = computed(() => {
    const action = this.pendingAction();
    return action ? this.text.actions[action] : '';
  });

  protected readonly rolesOpen = signal(false);
  protected readonly rolesPending = signal(false);
  private readonly chosenRoles = signal<readonly RoleEnum[]>([]);
  /** No role left, or the same ones: nothing to send. */
  protected readonly rolesUnchanged = computed(
    () =>
      this.chosenRoles().length === 0 || sameRoles(this.chosenRoles(), this.record()?.roles ?? []),
  );

  /** Answers of older loads (the id changed meanwhile) are ignored. */
  private loadToken = 0;

  constructor() {
    this.rolesControl.valueChanges.subscribe((roles) => this.chosenRoles.set(roles));
    effect(() => {
      const id = this.id();
      if (id) {
        untracked(() => void this.load(true));
      }
    });
  }

  ngOnInit(): void {
    if (!this.isNew()) {
      // Roles and password are set through their own actions once the account exists.
      this.form.controls.roles.disable();
      this.form.controls.password.disable();
    }
  }

  canLeave(): boolean | Promise<boolean> {
    return this.view().canLeave();
  }

  protected error(name: FieldName): string | null {
    return controlError(this.form.controls[name]);
  }

  /** Loads the account; `resetForm` false keeps changes typed meanwhile. */
  async load(resetForm: boolean): Promise<void> {
    const id = this.id();
    if (!id) {
      return;
    }
    const token = ++this.loadToken;
    this.loading.set(this.record() === null || resetForm);
    this.loadError.set(false);
    try {
      const user = await this.api.invoke(usersRetrieve, { id }, silentErrors());
      if (token === this.loadToken) {
        this.setRecord(user, resetForm || !this.form.dirty);
      }
    } catch (error: unknown) {
      if (token !== this.loadToken) {
        return;
      }
      const apiError = asApiError(error);
      if (apiError.status === 404) {
        void this.router.navigateByUrl('/404', { skipLocationChange: true });
      } else if (apiError.status !== 401) {
        this.loadError.set(true);
      }
    } finally {
      if (token === this.loadToken) {
        this.loading.set(false);
      }
    }
  }

  private setRecord(user: User, resetForm: boolean): void {
    this.record.set(user);
    if (resetForm) {
      this.form.reset({
        last_name: user.last_name,
        first_name: user.first_name,
        email: user.email,
        phone: user.phone,
        roles: user.roles,
        password: '',
      });
    }
  }

  protected readonly save = (value: UserFormValue): Promise<User> => {
    const user = this.record();
    const identity = {
      last_name: value.last_name,
      first_name: value.first_name,
      email: value.email,
      phone: value.phone,
    };
    if (!user) {
      return this.api.invoke(
        usersCreate,
        { body: { ...identity, roles: value.roles, password: value.password } },
        silentErrors(),
      );
    }
    return this.api.invoke(
      usersPartialUpdate,
      { id: user.id, body: { ...identity, version: user.version } },
      silentErrors(),
    );
  };

  protected readonly savedMessage = (result: unknown): string => {
    const user = result as User;
    const name = user.full_name || user.email;
    return this.isNew() ? this.text.created(name) : this.text.saved(name);
  };

  protected readonly fetchLatest: FormLatest = () => {
    const id = this.id() ?? '';
    return this.api.invoke(usersRetrieve, { id }, silentErrors()).then((user) => ({
      last_name: user.last_name,
      first_name: user.first_name,
      email: user.email,
      phone: user.phone,
    }));
  };

  protected onSaved(result: unknown): void {
    const user = result as User;
    if (this.isNew()) {
      void this.router.navigateByUrl(userUrl(user), { replaceUrl: true });
    } else {
      this.setRecord(user, true);
    }
  }

  protected onStatusChange(status: string): void {
    const user = this.record();
    const action = user ? actionFor(user.status, status as UserStatusEnum) : null;
    if (action) {
      this.ask(action);
    }
  }

  protected ask(action: AccountAction): void {
    this.pendingAction.set(action);
  }

  protected cancelAction(): void {
    if (!this.actionPending()) {
      this.pendingAction.set(null);
    }
  }

  protected async confirmAction(): Promise<void> {
    const action = this.pendingAction();
    const user = this.record();
    if (!action || !user || this.actionPending()) {
      return;
    }
    this.actionPending.set(true);
    try {
      const updated = await this.api.invoke(
        ACTION_CALLS[action],
        { id: user.id, body: { version: user.version } },
        silentErrors(),
      );
      this.setRecord(updated, !this.form.dirty);
      this.notifications.success(this.text.done[action](this.recordName()));
    } catch (error: unknown) {
      this.onActionError(error);
    } finally {
      this.actionPending.set(false);
      this.pendingAction.set(null);
    }
  }

  protected openRoles(): void {
    const user = this.record();
    if (user) {
      this.rolesControl.setValue(user.roles);
      this.rolesOpen.set(true);
    }
  }

  protected closeRoles(): void {
    if (!this.rolesPending()) {
      this.rolesOpen.set(false);
    }
  }

  protected async confirmRoles(event: Event): Promise<void> {
    event.preventDefault();
    const user = this.record();
    const roles = this.rolesControl.value;
    if (!user || this.rolesPending() || this.rolesUnchanged()) {
      return;
    }
    this.rolesPending.set(true);
    try {
      const updated = await this.api.invoke(
        usersRolesCreate,
        { id: user.id, body: { roles, version: user.version } },
        silentErrors(),
      );
      this.setRecord(updated, !this.form.dirty);
      this.notifications.success(
        this.text.rolesChanged(
          this.recordName(),
          rolesLabel(user.roles),
          rolesLabel(updated.roles),
        ),
      );
    } catch (error: unknown) {
      this.onActionError(error);
    } finally {
      this.rolesPending.set(false);
      this.rolesOpen.set(false);
    }
  }

  /**
   * Refusals of an action (own account, last active administrator or Responsable: D-14, D-69) and other errors
   * in a toast; a stale version (RG-26) also refreshes the account.
   */
  private onActionError(error: unknown): void {
    const apiError = asApiError(error);
    if (apiError.status === 401) {
      return;
    }
    this.notifications.error(apiError.message);
    if (apiError.status === 409) {
      void this.load(false);
    }
  }
}
