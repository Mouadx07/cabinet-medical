import { ChangeDetectionStrategy, Component, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { provideRouter } from '@angular/router';
import { Subject } from 'rxjs';

import { AuthService } from '../../core/auth/auth.service';
import { settle } from '../../core/auth/testing/auth-fakes';
import { ApiError } from '../../core/http/api-error';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { query } from '../../testing/dom';
import { INPUT_CLASS, controlError } from '../forms/form-field';
import { SKELETON_DELAY_MS } from '../states/loading';
import { FORM_COLUMNS_CLASS, FormLatest, FormView, SAVE_CANCELLED } from './form-view';
import { Notebook, NotebookPage } from './notebook';

const text = fr.formView;

@Component({
  imports: [FormView, Notebook, NotebookPage, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-form-view
      [form]="form"
      [save]="save"
      recordName="Youssef Amrani"
      saveLabel="Enregistrer le patient"
      [savedMessage]="savedMessage"
      [loading]="loading()"
      [error]="error()"
      [editable]="editable()"
      [pendingDraft]="pendingDraft()"
      [compareFields]="fields"
      [fetchLatest]="fetchLatest"
      (saved)="saved.push($event)"
      (reload)="reloads = reloads + 1"
      (retry)="retries = retries + 1"
    >
      <button formActions type="button" data-testid="extra-action">Nouveau rendez-vous</button>
      <span formStatus data-testid="status-slot">Actif</span>
      <div formCounters data-testid="counters-slot"></div>
      <div [class]="columns">
        <input
          id="last_name"
          data-testid="last_name"
          [class]="inputClass"
          [formControl]="form.controls.last_name"
          [attr.aria-invalid]="!!err('last_name')"
        />
        <input
          id="phone"
          data-testid="phone"
          [class]="inputClass"
          [formControl]="form.controls.phone"
          [attr.aria-invalid]="!!err('phone')"
        />
      </div>
      <mc-notebook label="Dossier du patient">
        <mc-notebook-page pageId="general" label="Général">Infos</mc-notebook-page>
        <mc-notebook-page pageId="contact" label="Contact">
          <input
            id="email"
            data-testid="email"
            [class]="inputClass"
            [formControl]="form.controls.email"
            [attr.aria-invalid]="!!err('email')"
          />
        </mc-notebook-page>
      </mc-notebook>
    </mc-form-view>
  `,
})
class HostPage {
  readonly form = new FormBuilder().nonNullable.group({
    last_name: ['Amrani', Validators.required],
    phone: ['0612345678'],
    email: ['y.amrani@example.ma', Validators.email],
  });
  readonly view = viewChild.required(FormView);
  readonly columns = FORM_COLUMNS_CLASS;
  readonly inputClass = INPUT_CLASS;
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly editable = signal(true);
  readonly pendingDraft = signal(false);
  readonly fields = { last_name: 'Nom', phone: 'Téléphone' };
  readonly calls: unknown[] = [];
  readonly responses: Subject<unknown>[] = [];
  readonly save = (value: unknown) => {
    this.calls.push(value);
    const response = new Subject<unknown>();
    this.responses.push(response);
    return response;
  };
  latest: Promise<Record<string, unknown>> = Promise.resolve({
    last_name: 'Amrani',
    phone: '0698765432',
  });
  readonly fetchLatest: FormLatest = () => this.latest;
  readonly savedMessage = () => 'Fiche de Youssef Amrani enregistrée.';
  readonly saved: unknown[] = [];
  reloads = 0;
  retries = 0;

  err(name: 'last_name' | 'phone' | 'email'): string | null {
    return controlError(this.form.controls[name]);
  }
}

describe('FormView (cahier §9.3, §9.4, RG-26)', () => {
  let fixture: ComponentFixture<HostPage>;
  let host: HostPage;
  let notifications: { success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
  const authStatus = signal<string>('authenticated');

  beforeEach(() => {
    notifications = { success: vi.fn(), error: vi.fn() };
    authStatus.set('authenticated');
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: NotificationService, useValue: notifications },
        { provide: AuthService, useValue: { status: authStatus } },
      ],
    });
    fixture = TestBed.createComponent(HostPage);
    host = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => vi.useRealTimers());

  async function stable(): Promise<void> {
    await settle();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function el(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function saveButton(): HTMLButtonElement {
    return query<HTMLButtonElement>(el(), '[data-testid="form-save"]');
  }

  function type(testId: string, value: string): void {
    const input = query<HTMLInputElement>(el(), `[data-testid="${testId}"]`);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  async function failSave(error: ApiError): Promise<void> {
    host.responses[host.responses.length - 1].error(error);
    await stable();
  }

  function staleError(): ApiError {
    return new ApiError(
      409,
      'stale_version',
      'Modifié par Salma Idrissi à 10:42',
      {},
      {
        modified_by: 'Salma Idrissi',
        modified_at: new Date().toISOString(),
      },
    );
  }

  it('test_s9_3_layout_actions_left_status_right_counters_and_sheet', () => {
    const header = saveButton().closest('[role="group"]');
    expect(header?.querySelector('[data-testid="extra-action"]')).not.toBeNull();
    expect(saveButton().textContent).toContain('Enregistrer le patient');
    expect(query(el(), '[data-testid="status-slot"]').parentElement?.className).toContain(
      'ms-auto',
    );
    expect(query(el(), '[data-testid="form-sheet"]').querySelector('#last_name')).not.toBeNull();
    expect(el().querySelector('[data-testid="counters-slot"]')).not.toBeNull();
  });

  it('test_s9_4_double_click_submits_once', async () => {
    saveButton().click();
    saveButton().click();
    query<HTMLFormElement>(el(), 'form').requestSubmit();
    fixture.detectChanges();
    expect(host.calls).toHaveLength(1);
    host.responses[0].next({ version: 2 });
    host.responses[0].complete();
    await stable();
    saveButton().click();
    expect(host.calls).toHaveLength(2);
  });

  it('test_s9_4_cancelled_save_is_quiet_and_keeps_the_input', async () => {
    type('phone', '0611111111');
    saveButton().click();
    fixture.detectChanges();
    host.responses[0].error(SAVE_CANCELLED);
    await stable();
    expect(notifications.error).not.toHaveBeenCalled();
    expect(notifications.success).not.toHaveBeenCalled();
    expect(saveButton().disabled).toBe(false);
    expect(query(el(), '[data-testid="form-save-state"]').textContent).toContain(text.dirty);
    expect(el().querySelector('[data-testid="form-errors"]')).toBeNull();
  });

  it('test_s9_4_submit_disabled_with_spinner_while_pending', async () => {
    saveButton().click();
    fixture.detectChanges();
    expect(saveButton().disabled).toBe(true);
    expect(saveButton().textContent).toContain(text.saving);
    expect(saveButton().querySelector('.animate-spin')).not.toBeNull();
    host.responses[0].next({});
    host.responses[0].complete();
    await stable();
    expect(saveButton().disabled).toBe(false);
    expect(saveButton().textContent).toContain('Enregistrer le patient');
  });

  it('test_s9_4_success_toast_and_pristine_after_save', async () => {
    type('phone', '0611111111');
    expect(query(el(), '[data-testid="form-save-state"]').textContent).toContain(text.dirty);
    saveButton().click();
    host.responses[0].next({ version: 2 });
    host.responses[0].complete();
    await stable();
    expect(host.calls[0]).toEqual({
      last_name: 'Amrani',
      phone: '0611111111',
      email: 'y.amrani@example.ma',
    });
    expect(notifications.success).toHaveBeenCalledWith('Fiche de Youssef Amrani enregistrée.');
    expect(host.saved).toEqual([{ version: 2 }]);
    expect(host.form.dirty).toBe(false);
    expect(query(el(), '[data-testid="form-save-state"]').textContent).toMatch(
      /Enregistré à \d\d:\d\d/,
    );
  });

  it('test_s9_4_input_typed_while_saving_stays_unsaved', async () => {
    type('phone', '0611111111');
    saveButton().click();
    type('phone', '0622222222');
    host.responses[0].next({});
    host.responses[0].complete();
    await stable();
    expect(host.form.dirty).toBe(true);
    expect(query(el(), '[data-testid="form-save-state"]').textContent).toContain(text.dirty);
  });

  it('test_s9_4_invalid_submit_focuses_first_error_without_saving', async () => {
    type('last_name', '');
    saveButton().click();
    await stable();
    expect(host.calls).toHaveLength(0);
    expect(document.activeElement).toBe(query(el(), '[data-testid="last_name"]'));
    expect(query(el(), '#last_name').getAttribute('aria-invalid')).toBe('true');
  });

  it('test_s9_4_first_error_in_hidden_tab_opens_that_tab', async () => {
    document.body.appendChild(el());
    type('email', 'pas-un-email');
    const panel = query(el(), '[data-testid="email"]').closest('[role="tabpanel"]');
    expect(panel?.hasAttribute('hidden')).toBe(true);
    saveButton().click();
    await stable();
    await stable();
    expect(panel?.hasAttribute('hidden')).toBe(false);
    expect(document.activeElement).toBe(query(el(), '[data-testid="email"]'));
    el().remove();
  });

  it('test_s9_4_server_400_errors_show_under_fields_and_banner', async () => {
    saveButton().click();
    await failSave(
      new ApiError(400, 'validation_error', 'Certains champs sont invalides.', {
        phone: ['Ce numéro est déjà utilisé.'],
        non_field_errors: ['Un patient identique existe déjà.'],
      }),
    );
    expect(host.err('phone')).toBe('Ce numéro est déjà utilisé.');
    expect(query(el(), '[data-testid="form-errors"]').textContent).toContain(
      'Un patient identique existe déjà.',
    );
    expect(document.activeElement).toBe(query(el(), '[data-testid="phone"]'));
    expect(notifications.error).not.toHaveBeenCalled();
  });

  it('test_s9_4_server_400_without_fields_shows_its_message_in_the_banner', async () => {
    saveButton().click();
    await failSave(new ApiError(400, 'validation_error', 'Certains champs sont invalides.'));
    expect(query(el(), '[data-testid="form-errors"]').textContent).toContain(
      'Certains champs sont invalides.',
    );
  });

  it('test_s9_4_other_error_shows_toast_and_keeps_input', async () => {
    type('phone', '0611111111');
    saveButton().click();
    await failSave(new ApiError(500, 'server_error', fr.errors.server_error));
    expect(notifications.error).toHaveBeenCalledWith(fr.errors.server_error);
    expect(host.form.controls.phone.value).toBe('0611111111');
    expect(host.form.dirty).toBe(true);
    expect(saveButton().disabled).toBe(false);
  });

  it('test_s9_4_401_leaves_the_session_dialog_alone_and_keeps_input', async () => {
    type('phone', '0611111111');
    saveButton().click();
    await failSave(new ApiError(401, 'not_authenticated', fr.errors.not_authenticated));
    expect(notifications.error).not.toHaveBeenCalled();
    expect(el().querySelector('[data-testid="stale-dialog"]')).toBeNull();
    expect(host.form.controls.phone.value).toBe('0611111111');
  });

  it('test_rg26_stale_version_409_shows_dialog_with_author_and_time', async () => {
    type('phone', '0611111111');
    saveButton().click();
    await failSave(staleError());
    const dialog = query(el(), '[role="alertdialog"]');
    expect(dialog.textContent).toContain(text.staleHeading);
    expect(query(el(), '[data-testid="stale-sentence"]').textContent).toMatch(
      /modifiée par Salma Idrissi à \d\d:\d\d/,
    );
    expect(notifications.error).not.toHaveBeenCalled();
    expect(host.form.controls.phone.value).toBe('0611111111');
  });

  it('test_rg26_stale_dialog_falls_back_to_api_message_without_author', async () => {
    saveButton().click();
    await failSave(new ApiError(409, 'stale_version', fr.errors.stale_version));
    expect(query(el(), '[data-testid="stale-sentence"]').textContent?.trim()).toBe(
      fr.errors.stale_version,
    );
  });

  it('test_rg26_reload_emits_reload_and_closes_dialog', async () => {
    saveButton().click();
    await failSave(staleError());
    query(el(), '[data-testid="stale-reload"]').click();
    fixture.detectChanges();
    expect(host.reloads).toBe(1);
    expect(el().querySelector('[data-testid="stale-dialog"]')).toBeNull();
  });

  it('test_rg26_compare_lists_differing_fields', async () => {
    type('phone', '0611111111');
    saveButton().click();
    await failSave(staleError());
    query(el(), '[data-testid="stale-compare"]').click();
    await stable();
    const rows = el().querySelectorAll('[data-testid="stale-differences"] tbody tr');
    expect(rows).toHaveLength(1);
    expect(rows[0].getAttribute('data-field')).toBe('phone');
    expect(rows[0].textContent).toContain('Téléphone');
    expect(rows[0].textContent).toContain('0611111111');
    expect(rows[0].textContent).toContain('0698765432');
  });

  it('test_rg26_compare_failure_shows_an_error_in_the_dialog', async () => {
    host.latest = Promise.reject(new Error('offline'));
    host.latest.catch(() => undefined);
    saveButton().click();
    await failSave(staleError());
    query(el(), '[data-testid="stale-compare"]').click();
    await stable();
    expect(query(el(), '[data-testid="stale-dialog"]').closest('section')?.textContent).toContain(
      text.compareError,
    );
  });

  it('test_rg26_continue_keeps_input_and_never_overwrites', async () => {
    type('phone', '0611111111');
    saveButton().click();
    await failSave(staleError());
    query(el(), '[data-testid="stale-continue"]').click();
    fixture.detectChanges();
    expect(el().querySelector('[data-testid="stale-dialog"]')).toBeNull();
    expect(host.form.controls.phone.value).toBe('0611111111');
    expect(host.form.dirty).toBe(true);
    expect(host.reloads).toBe(0);
  });

  it('test_s9_4_pristine_form_leaves_without_dialog', () => {
    expect(host.view().canLeave()).toBe(true);
    expect(el().querySelector('[data-testid="leave-body"]')).toBeNull();
  });

  it('test_s9_4_dirty_form_asks_before_leaving_and_stays_on_cancel', async () => {
    type('phone', '0611111111');
    const answer = host.view().canLeave();
    fixture.detectChanges();
    expect(query(el(), '[data-testid="leave-body"]').textContent).toContain('Youssef Amrani');
    query(el(), '[data-testid="leave-stay"]').click();
    fixture.detectChanges();
    await expect(answer).resolves.toBe(false);
    expect(el().querySelector('[data-testid="leave-body"]')).toBeNull();
    expect(host.form.controls.phone.value).toBe('0611111111');
  });

  it('test_s9_4_dirty_form_leaves_after_confirm', async () => {
    type('phone', '0611111111');
    const answer = host.view().canLeave();
    fixture.detectChanges();
    query(el(), '[data-testid="leave-confirm"]').click();
    await expect(answer).resolves.toBe(true);
  });

  it('test_s9_4_read_only_form_has_no_save_and_no_guard', () => {
    host.editable.set(false);
    fixture.detectChanges();
    host.form.markAsDirty();
    expect(el().querySelector('[data-testid="form-save"]')).toBeNull();
    expect(host.view().canLeave()).toBe(true);
  });

  it('test_s9_4_unsent_chatter_note_is_guarded_even_on_a_read_only_record', async () => {
    host.editable.set(false);
    host.pendingDraft.set(true);
    fixture.detectChanges();
    const answer = host.view().canLeave();
    fixture.detectChanges();
    expect(query(el(), '[data-testid="leave-body"]').textContent).toContain('Youssef Amrani');
    query(el(), '[data-testid="leave-stay"]').click();
    await expect(answer).resolves.toBe(false);
  });

  it('test_s9_4_beforeunload_prevented_only_when_dirty', () => {
    const pristine = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(pristine);
    expect(pristine.defaultPrevented).toBe(false);

    type('phone', '0611111111');
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);

    // Logout / inactivity sign-out: the session is anonymous before the redirect.
    authStatus.set('anonymous');
    const loggedOut = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(loggedOut);
    expect(loggedOut.defaultPrevented).toBe(false);
  });

  it('test_s9_4_skeleton_after_300ms_and_error_retry', async () => {
    vi.useFakeTimers();
    host.loading.set(true);
    fixture.detectChanges();
    expect(el().querySelector('[data-testid="form-skeleton"]')).toBeNull();
    expect(query(el(), 'form').hidden).toBe(true);
    vi.advanceTimersByTime(SKELETON_DELAY_MS + 1);
    fixture.detectChanges();
    expect(el().querySelector('[data-testid="form-skeleton"]')).not.toBeNull();

    host.loading.set(false);
    host.error.set(true);
    fixture.detectChanges();
    expect(query(el(), '[data-testid="form-error"]').textContent).toContain(text.errorTitle);
    query(el(), '[data-testid="retry"]').click();
    expect(host.retries).toBe(1);
  });
});
