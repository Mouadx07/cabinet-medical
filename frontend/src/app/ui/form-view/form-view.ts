import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormGroup } from '@angular/forms';
import { LucideRotateCw, LucideTriangleAlert } from '@lucide/angular';
import { Observable, firstValueFrom, isObservable, map, startWith, switchMap } from 'rxjs';

import { AuthService } from '../../core/auth/auth.service';
import { applyServerErrors } from '../../core/forms/apply-server-errors';
import { asApiError } from '../../core/http/api-error';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import {
  DANGER_BUTTON_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../buttons/button-classes';
import { ModalDialog } from '../dialog/modal-dialog';
import { formatTime } from '../format/format';
import { SKELETON_DELAY_MS } from '../states/loading';
import { CompareFields, fieldDifferences, sameValue } from './form-view.model';
import { revealElement } from './notebook';
import {
  FieldDifference,
  StaleVersion,
  StaleVersionDialog,
  staleVersionOf,
} from './stale-version-dialog';

/**
 * Saves the form value (the screen adds the record's `version`, RG-26). Resolves (or
 * completes) on success, fails with the API error. Send the request with `silentErrors()`:
 * the form view shows field errors, the 409 dialog and the error toast itself.
 */
export type FormSave<V> = (value: V) => Observable<unknown> | Promise<unknown>;

/**
 * Rejection value of a save the user backed out of (e.g. closing a confirmation the save
 * waited on): no toast, no « Enregistré », the form stays as typed.
 */
export const SAVE_CANCELLED: unique symbol = Symbol('SAVE_CANCELLED');

/** Loads the saved version of the record (field → API value) for the 409 comparison. */
export type FormLatest = () =>
  Observable<Readonly<Record<string, unknown>>> | Promise<Readonly<Record<string, unknown>>>;

/** Two columns of fields from 768 px, one below (cahier §9.3 « champs sur deux colonnes »). */
export const FORM_COLUMNS_CLASS = 'grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2';

const SKELETON_LINES = [0, 1, 2, 3];

function toPromise<T>(result: Observable<T> | Promise<T>): Promise<T | undefined> {
  return isObservable(result) ? firstValueFrom(result, { defaultValue: undefined }) : result;
}

/**
 * Form view of the kit (cahier §9.3): header with the action buttons on the left (save +
 * projected `[formActions]`) and the status (`[formStatus]`: segmented control or stepper)
 * on the right, the smart counters row (`[formCounters]`), then the centred sheet (default
 * content: fields in `FORM_COLUMNS_CLASS` columns, `mc-notebook` tabs). Fields bind with
 * `[formControl]`. Handles the §9.4 states: skeleton after 300 ms, load error with
 * « Réessayer », save button disabled with a spinner while pending (one request per
 * submit), errors under the fields with focus on the first one (opening its tab), precise
 * success toast, unsaved-changes confirmation (`canLeave()` for `unsavedChangesGuard`, and
 * the browser prompt on reload / close), and the RG-26 stale-version dialog.
 */
@Component({
  selector: 'mc-form-view',
  imports: [LucideRotateCw, LucideTriangleAlert, ModalDialog, StaleVersionDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block',
    '(window:beforeunload)': 'onBeforeUnload($event)',
  },
  template: `
    @if (error() && !loading()) {
      <div
        role="alert"
        data-testid="form-error"
        class="mx-auto max-w-[1100px] rounded-panel border border-border bg-surface px-6 py-12 text-center"
      >
        <div
          class="mx-auto mb-3 flex size-12 items-center justify-center rounded-card bg-danger-tint text-danger"
          aria-hidden="true"
        >
          <svg lucideTriangleAlert [size]="22"></svg>
        </div>
        <p class="text-15 font-semibold text-text">{{ errorTitle() }}</p>
        <p class="mt-1 text-sm text-text-muted">{{ text.errorBody }}</p>
        <button
          type="button"
          data-testid="retry"
          [class]="secondaryClass + ' mt-5'"
          (click)="retry.emit()"
        >
          <svg lucideRotateCw [size]="14" aria-hidden="true"></svg>{{ text.retry }}
        </button>
      </div>
    } @else if (loading()) {
      <div role="status" [attr.aria-label]="text.loading" aria-busy="true">
        @if (showSkeleton()) {
          <div
            data-testid="form-skeleton"
            class="mx-auto flex max-w-[1100px] flex-col gap-4 rounded-panel border border-border bg-surface px-6 py-5"
          >
            <span [class]="skeletonClass + ' h-6 w-1/3'"></span>
            <div [class]="columnsClass">
              @for (line of skeletonLines; track line) {
                <span [class]="skeletonClass + ' h-10'"></span>
              }
            </div>
          </div>
        }
      </div>
    }
    <form
      novalidate
      data-testid="form-view"
      [hidden]="loading() || error()"
      [attr.aria-busy]="pending()"
      class="mx-auto flex w-full max-w-[1100px] flex-col gap-4"
      (submit)="onSubmit($event)"
    >
      <div class="flex flex-wrap items-center gap-3">
        <div
          role="group"
          [attr.aria-label]="text.actions"
          class="flex flex-wrap items-center gap-2"
        >
          @if (editable()) {
            <button
              type="submit"
              data-testid="form-save"
              [class]="primaryClass"
              [disabled]="pending()"
            >
              @if (pending()) {
                <span [class]="spinnerClass" aria-hidden="true"></span>{{ pendingLabel() }}
              } @else {
                {{ saveLabel() }}
              }
            </button>
          }
          <ng-content select="[formActions]" />
        </div>
        <p aria-live="polite" data-testid="form-save-state" class="text-12 font-medium">
          @if (editable() && dirty()) {
            <span class="rounded-pill bg-warning-tint px-2.5 py-1 text-warning">{{
              text.dirty
            }}</span>
          } @else if (savedAt(); as time) {
            <span class="text-success">{{ text.savedAt(time) }}</span>
          }
        </p>
        <div class="ms-auto flex flex-wrap items-center gap-2">
          <ng-content select="[formStatus]" />
        </div>
      </div>
      @if (formErrors().length > 0) {
        <div
          role="alert"
          tabindex="-1"
          data-testid="form-errors"
          class="rounded-control bg-danger-tint px-4 py-3 text-sm font-medium text-danger"
        >
          @for (message of formErrors(); track $index) {
            <p>{{ message }}</p>
          }
        </div>
      }
      <ng-content select="[formCounters]" />
      <div
        data-testid="form-sheet"
        class="flex flex-col gap-5 rounded-panel border border-border bg-surface px-4 py-5 md:px-6"
      >
        <ng-content />
      </div>
    </form>

    <mc-stale-version-dialog
      [stale]="stale()"
      [canCompare]="!!fetchLatest() && !!compareFields()"
      [comparing]="comparing()"
      [compareError]="compareError()"
      [differences]="differences()"
      (reload)="onReload()"
      (compare)="compareVersions()"
      (continueEditing)="closeStale()"
    />

    <mc-modal-dialog
      [open]="leaveOpen()"
      [heading]="text.leaveHeading"
      dialogRole="alertdialog"
      [dismissible]="true"
      (dismissed)="answerLeave(false)"
    >
      <p body data-testid="leave-body">{{ text.leaveBody(recordName()) }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          data-testid="leave-stay"
          cdkFocusInitial
          [class]="secondaryClass"
          (click)="answerLeave(false)"
        >
          {{ text.stay }}
        </button>
        <button
          type="button"
          data-testid="leave-confirm"
          [class]="dangerClass"
          (click)="answerLeave(true)"
        >
          {{ text.leave }}
        </button>
      </div>
    </mc-modal-dialog>
  `,
})
export class FormView<V = unknown> {
  readonly form = input.required<FormGroup>();
  /** Save call; required when `editable`. */
  readonly save = input<FormSave<V> | null>(null);
  /** Name of the record in the leave dialog (« Youssef Amrani »). */
  readonly recordName = input.required<string>();
  /** Action verb of the save button (« Enregistrer le patient », cahier §9.5). */
  readonly saveLabel = input<string>(fr.formView.save);
  readonly pendingLabel = input<string>(fr.formView.saving);
  /** Precise success toast (« Fiche de Youssef Amrani enregistrée. »); none when null. */
  readonly savedMessage = input<((result: unknown) => string) | string | null>(null);
  /** `false` = read-only record (role without the right, finalized record): no save, no guard. */
  readonly editable = input(true);
  /**
   * Text typed next to the form and not sent yet (the chatter note, T-19): guarded like
   * unsaved changes, even on a read-only record.
   */
  readonly pendingDraft = input(false);
  readonly loading = input(false);
  readonly error = input(false);
  readonly errorTitle = input<string>(fr.formView.errorTitle);
  /**
   * Fields of the 409 comparison (field → label, or label + formatter), only the ones the
   * user may see (no clinical field for a non-doctor, RG-30).
   */
  readonly compareFields = input<CompareFields | null>(null);
  readonly fetchLatest = input<FormLatest | null>(null);

  /** The save succeeded (the screen stores the new `version`). */
  readonly saved = output<unknown>();
  /** Reload the record (409 dialog): the screen fetches it and resets the form. */
  readonly reload = output();
  readonly retry = output();

  protected readonly text = fr.formView;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly dangerClass = DANGER_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly columnsClass = FORM_COLUMNS_CLASS;
  protected readonly skeletonLines = SKELETON_LINES;
  protected readonly skeletonClass = 'block animate-pulse rounded-chip bg-surface-muted';

  private readonly notifications = inject(NotificationService);
  private readonly auth = inject(AuthService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly cdr = inject(ChangeDetectorRef);

  readonly pending = signal(false);
  protected readonly savedAt = signal<string | null>(null);
  protected readonly formErrors = signal<readonly string[]>([]);
  protected readonly stale = signal<StaleVersion | null>(null);
  protected readonly comparing = signal(false);
  protected readonly compareError = signal(false);
  protected readonly differences = signal<readonly FieldDifference[] | null>(null);
  protected readonly leaveOpen = signal(false);
  protected readonly showSkeleton = signal(false);
  private leaveAnswer: ((leave: boolean) => void) | null = null;

  /** The form has changes not saved yet (follows the form's own events). */
  readonly dirty = toSignal(
    toObservable(this.form).pipe(
      switchMap((form) =>
        form.events.pipe(
          startWith(null),
          map(() => form.dirty),
        ),
      ),
    ),
    { initialValue: false },
  );
  private readonly guarded = computed(
    () => (this.editable() && this.dirty()) || this.pendingDraft(),
  );

  constructor() {
    // Skeleton only when the load lasts > 300 ms (cahier §9.4).
    effect((onCleanup) => {
      if (!this.loading()) {
        this.showSkeleton.set(false);
        return;
      }
      const timer = setTimeout(() => this.showSkeleton.set(true), SKELETON_DELAY_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    void this.submit();
  }

  /**
   * Validates then saves once: a second submit while the first is pending is ignored
   * (double click, Enter + click), cahier §9.4 « aucun double envoi ».
   */
  async submit(): Promise<void> {
    const save = this.save();
    if (this.pending() || !this.editable() || !save) {
      return;
    }
    const form = this.form();
    this.formErrors.set([]);
    if (form.invalid) {
      form.markAllAsTouched();
      this.cdr.markForCheck();
      this.focusFirstError();
      return;
    }
    const value = form.getRawValue() as V;
    this.pending.set(true);
    try {
      let result: unknown;
      try {
        result = await toPromise(save(value));
      } catch (error: unknown) {
        if (error !== SAVE_CANCELLED) {
          this.onSaveError(error);
        }
        return;
      }
      // Changes typed while the request was pending stay « non enregistrées ».
      if (sameValue(form.getRawValue(), value)) {
        form.markAsPristine();
      }
      this.savedAt.set(formatTime(new Date()));
      const message = this.savedMessage();
      const detail = typeof message === 'function' ? message(result) : message;
      if (detail) {
        this.notifications.success(detail);
      }
      this.saved.emit(result);
    } finally {
      this.pending.set(false);
      this.cdr.markForCheck();
    }
  }

  private onSaveError(error: unknown): void {
    const apiError = asApiError(error);
    // 401: the session-expired dialog takes over and keeps the input (T-12).
    if (apiError.status === 401) {
      return;
    }
    if (apiError.status === 409 && apiError.code === 'stale_version') {
      this.differences.set(null);
      this.compareError.set(false);
      this.stale.set(staleVersionOf(apiError));
      return;
    }
    if (apiError.status === 400) {
      const form = this.form();
      const unmatched = applyServerErrors(form, apiError);
      const matched = Object.keys(apiError.fields).some(
        (path) => path !== 'non_field_errors' && form.get(path) !== null,
      );
      this.formErrors.set(unmatched.length > 0 ? unmatched : matched ? [] : [apiError.message]);
      this.cdr.markForCheck();
      this.focusFirstError();
      return;
    }
    this.notifications.error(apiError.message);
  }

  /**
   * Focus on the first invalid field (cahier §9.4), after it renders with `aria-invalid`.
   * A field inside a hidden notebook page opens that page first. No invalid field (an
   * error not tied to a field) → the error banner.
   */
  private focusFirstError(): void {
    afterNextRender(
      () => {
        const root = this.host.nativeElement;
        const field = root.querySelector<HTMLElement>('[aria-invalid="true"]');
        if (!field) {
          root.querySelector<HTMLElement>('[data-testid="form-errors"]')?.focus();
          return;
        }
        if (field.closest('[hidden]')) {
          revealElement(field);
          this.cdr.markForCheck();
          afterNextRender(() => field.focus(), { injector: this.injector });
        } else {
          field.focus();
        }
      },
      { injector: this.injector },
    );
  }

  protected onReload(): void {
    this.closeStale();
    this.formErrors.set([]);
    this.savedAt.set(null);
    this.reload.emit();
  }

  protected closeStale(): void {
    this.stale.set(null);
    this.differences.set(null);
    this.compareError.set(false);
    this.comparing.set(false);
  }

  protected async compareVersions(): Promise<void> {
    const fetchLatest = this.fetchLatest();
    const fields = this.compareFields();
    if (!fetchLatest || !fields || this.comparing()) {
      return;
    }
    this.comparing.set(true);
    this.compareError.set(false);
    try {
      const latest = (await toPromise(fetchLatest())) ?? {};
      if (this.stale()) {
        const mine = this.form().getRawValue() as Record<string, unknown>;
        this.differences.set(fieldDifferences(mine, latest, fields));
      }
    } catch {
      this.compareError.set(true);
    } finally {
      this.comparing.set(false);
    }
  }

  /**
   * For `unsavedChangesGuard`: leaves at once when nothing is pending, otherwise asks the
   * user (cahier §9.4 « confirmation avant de quitter la page »).
   */
  canLeave(): boolean | Promise<boolean> {
    if (!this.guarded()) {
      return true;
    }
    this.leaveAnswer?.(false);
    this.leaveOpen.set(true);
    return new Promise<boolean>((resolve) => (this.leaveAnswer = resolve));
  }

  protected answerLeave(leave: boolean): void {
    this.leaveOpen.set(false);
    this.leaveAnswer?.(leave);
    this.leaveAnswer = null;
  }

  /**
   * Browser prompt on reload / tab close while changes are not saved. Never after a
   * logout or an inactivity sign-out: the session is already anonymous then, and the
   * redirect must not leave the record on an unattended screen.
   */
  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.guarded() && this.auth.status() !== 'anonymous') {
      event.preventDefault();
      // Legacy browsers only show the prompt when returnValue is set.
      event.returnValue = '';
    }
  }
}
