import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { User } from '../../core/api/models/user';
import { settle } from '../../core/auth/testing/auth-fakes';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { query } from '../../testing/dom';
import { aUser } from './testing/users-fixtures';
import { UserFormPage } from './user-form.page';

const text = fr.pages.users;

/** Fictitious temporary password of the tests (no secret). */
const PROVISIONAL = 'Cabinet-Provisoire-2026';

describe('UserFormPage (EF-08 → EF-10, RG-02, RG-04)', () => {
  let backend: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;
  let success: ReturnType<typeof vi.spyOn>;
  let failure: ReturnType<typeof vi.spyOn>;
  let fixture: ComponentFixture<UserFormPage>;
  let root: HTMLElement;

  async function setup(selfId = 'admin-1'): Promise<void> {
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...shellProviders()] });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn('ADMIN', { id: selfId });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    success = vi.spyOn(TestBed.inject(NotificationService), 'success');
    failure = vi.spyOn(TestBed.inject(NotificationService), 'error');
  }

  async function done(): Promise<void> {
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function render(id?: string): Promise<void> {
    fixture = TestBed.createComponent(UserFormPage);
    if (id) {
      fixture.componentRef.setInput('id', id);
    }
    root = fixture.nativeElement as HTMLElement;
    await done();
  }

  /** Opens the account `user` (GET answered). */
  async function openAccount(user: User = aUser(), selfId?: string): Promise<void> {
    await setup(selfId);
    await render(user.id);
    expectGet(user.id).flush(user);
    await done();
  }

  function expectGet(id: string): TestRequest {
    return backend.expectOne({ method: 'GET', url: `/api/users/${id}` });
  }

  function type(selector: string, value: string): void {
    const input = query<HTMLInputElement | HTMLSelectElement>(root, selector);
    input.value = value;
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input'));
    input.dispatchEvent(new Event('blur'));
  }

  async function click(selector: string): Promise<void> {
    query<HTMLElement>(root, selector).click();
    await done();
  }

  function testIds(): string[] {
    return [...root.querySelectorAll<HTMLElement>('[data-testid]')].map(
      (element) => element.dataset['testid'] ?? '',
    );
  }

  afterEach(() => {
    backend.verify();
    vi.restoreAllMocks();
  });

  it('test_ef08_create_sends_typed_temporary_password_and_roles', async () => {
    await setup();
    await render();
    expect(root.textContent).toContain(text.createIntro);
    expect(testIds()).not.toContain('action-deactivate');

    type('#user-last_name', 'Bennani');
    type('#user-first_name', 'Salma');
    type('#user-email', 's.bennani@medicab.test');
    await click('#user-roles-RESPONSABLE');
    await click('#user-roles-MEDECIN');
    type('#user-password', PROVISIONAL);
    await click('[data-testid="form-save"]');

    const request = backend.expectOne({ method: 'POST', url: '/api/users' });
    expect(request.request.body).toEqual({
      last_name: 'Bennani',
      first_name: 'Salma',
      email: 's.bennani@medicab.test',
      phone: '',
      roles: ['MEDECIN', 'RESPONSABLE'],
      password: PROVISIONAL,
    });
    request.flush(aUser({ id: 'u-9', full_name: 'Salma Bennani', must_change_password: true }), {
      status: 201,
      statusText: 'Created',
    });
    await done();

    expect(success).toHaveBeenCalledWith(text.created('Salma Bennani'));
    expect(navigate).toHaveBeenCalledWith('/apps/users/u-9', { replaceUrl: true });
  });

  it('test_ef08_incomplete_form_is_not_sent_and_focuses_first_error', async () => {
    await setup();
    await render();

    type('#user-password', 'court');
    await click('[data-testid="form-save"]');

    expect(document.activeElement?.id).toBe('user-last_name');
    expect(root.textContent).toContain(fr.validation.minLength(12));
    expect(root.textContent).toContain(fr.validation.required);
  });

  it('test_ef08_duplicate_email_error_shown_under_the_field', async () => {
    await setup();
    await render();
    type('#user-last_name', 'Tazi');
    type('#user-first_name', 'Karim');
    type('#user-email', 'k.tazi@medicab.test');
    await click('#user-roles-SECRETAIRE');
    type('#user-password', PROVISIONAL);
    await click('[data-testid="form-save"]');

    backend.expectOne({ method: 'POST', url: '/api/users' }).flush(
      {
        code: 'validation_error',
        message: 'Certains champs sont invalides.',
        fields: { email: ['Un compte existe déjà avec cette adresse e-mail.'] },
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await done();

    expect(query(root, '#user-email-error').textContent).toContain(
      'Un compte existe déjà avec cette adresse e-mail.',
    );
    expect(document.activeElement?.id).toBe('user-email');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('test_rg26_edit_sends_identity_with_version_only', async () => {
    await openAccount();
    expect(query(root, '[data-testid="user-heading"]').textContent).toContain('Karim Tazi');
    expect(root.querySelector('#user-password')).toBeNull();

    type('#user-phone', '0698765432');
    await click('[data-testid="form-save"]');

    const request = backend.expectOne({ method: 'PATCH', url: '/api/users/u-1' });
    expect(request.request.body).toEqual({
      last_name: 'Tazi',
      first_name: 'Karim',
      email: 'k.tazi@medicab.test',
      phone: '0698765432',
      version: 3,
    });
    request.flush(aUser({ phone: '0698765432', version: 4 }));
    await done();
    expect(success).toHaveBeenCalledWith(text.saved('Karim Tazi'));
  });

  it('test_ef09_deactivation_confirms_naming_the_user_then_sends_version', async () => {
    await openAccount();

    await click('[data-testid="action-deactivate"]');
    expect(query(root, '[role="alertdialog"]').textContent).toContain(
      text.confirm.deactivate.heading('Karim Tazi'),
    );
    expect(query(root, '[data-testid="action-body"]').textContent).toContain('Karim Tazi');

    await click('[data-testid="action-confirm"]');
    const request = backend.expectOne({ method: 'POST', url: '/api/users/u-1/deactivate' });
    expect(request.request.body).toEqual({ version: 3 });
    request.flush(aUser({ status: 'inactive', is_active: false, version: 4 }));
    await done();

    expect(success).toHaveBeenCalledWith(text.done.deactivate('Karim Tazi'));
    expect(root.querySelector('[role="alertdialog"]')).toBeNull();
    expect(testIds()).toContain('action-reactivate');
    expect(query(root, '[data-testid="status-option"][aria-checked="true"]').textContent).toContain(
      text.statuses.inactive,
    );
  });

  it('test_ef09_cancelled_deactivation_sends_nothing', async () => {
    await openAccount();

    await click('[data-testid="action-deactivate"]');
    await click('[data-testid="action-cancel"]');

    expect(root.querySelector('[role="alertdialog"]')).toBeNull();
    backend.expectNone('/api/users/u-1/deactivate');
  });

  it('test_ef09_status_control_opens_the_same_confirmation', async () => {
    await openAccount();

    await click('[data-testid="status-option"][data-value="inactive"]');

    expect(query(root, '[role="alertdialog"]').textContent).toContain(
      text.confirm.deactivate.heading('Karim Tazi'),
    );
  });

  it('test_d40_inactive_account_can_be_reactivated', async () => {
    await openAccount(aUser({ status: 'inactive', is_active: false }));
    expect(testIds()).not.toContain('action-deactivate');

    await click('[data-testid="action-reactivate"]');
    await click('[data-testid="action-confirm"]');
    backend
      .expectOne({ method: 'POST', url: '/api/users/u-1/reactivate' })
      .flush(aUser({ version: 4 }));
    await done();

    expect(success).toHaveBeenCalledWith(text.done.reactivate('Karim Tazi'));
  });

  it('test_rg01_unlock_offered_only_for_a_locked_account', async () => {
    await openAccount(aUser({ status: 'locked', locked_until: '2026-12-01T10:15:00Z' }));

    await click('[data-testid="action-unlock"]');
    expect(query(root, '[role="alertdialog"]').textContent).toContain(
      text.confirm.unlock.heading('Karim Tazi'),
    );
    await click('[data-testid="action-confirm"]');
    const request = backend.expectOne({ method: 'POST', url: '/api/users/u-1/unlock' });
    expect(request.request.body).toEqual({ version: 3 });
    request.flush(aUser({ version: 4 }));
    await done();

    expect(success).toHaveBeenCalledWith(text.done.unlock('Karim Tazi'));
    expect(testIds()).not.toContain('action-unlock');
  });

  it('test_ef10_d69_roles_dialog_sends_new_roles_and_version', async () => {
    await openAccount();

    await click('[data-testid="change-roles"]');
    const dialog = query(root, '[role="dialog"]');
    expect(dialog.textContent).toContain(text.rolesHeading('Karim Tazi'));
    // The user is signed out by the change: said before it is confirmed.
    expect(dialog.textContent).toContain('devra ensuite se reconnecter');
    const confirm = query<HTMLButtonElement>(root, '[data-testid="roles-confirm"]');
    expect(query<HTMLInputElement>(root, '#user-new-roles-MEDECIN').checked).toBe(true);
    expect(confirm.disabled).toBe(true); // same roles

    await click('#user-new-roles-MEDECIN');
    expect(confirm.disabled).toBe(true); // no role left
    await click('#user-new-roles-MEDECIN');
    await click('#user-new-roles-RESPONSABLE');
    await click('[data-testid="roles-confirm"]');
    const request = backend.expectOne({ method: 'POST', url: '/api/users/u-1/roles' });
    expect(request.request.body).toEqual({ roles: ['MEDECIN', 'RESPONSABLE'], version: 3 });
    request.flush(aUser({ roles: ['MEDECIN', 'RESPONSABLE'], version: 4 }));
    await done();

    expect(success).toHaveBeenCalledWith(
      text.rolesChanged('Karim Tazi', 'Médecin', 'Médecin + Responsable du cabinet'),
    );
    expect(query(root, '[data-testid="user-role"]').textContent?.trim()).toBe(
      'Rôles : Médecin + Responsable du cabinet',
    );
  });

  it('test_d69_forbidden_combinations_are_disabled_with_their_reason', async () => {
    await setup();
    await render();
    await click('#user-roles-MEDECIN');

    const secretary = query<HTMLInputElement>(root, '#user-roles-SECRETAIRE');
    expect(secretary.getAttribute('aria-disabled')).toBe('true');
    expect(query(root, '#user-roles-SECRETAIRE-blocked').textContent?.trim()).toBe(
      text.roleBlocked.careAndDesk,
    );
    expect(query(root, '#user-roles-ADMIN-blocked').textContent?.trim()).toBe(
      text.roleBlocked.adminAlone,
    );
    expect(query(root, '#user-roles-RESPONSABLE').hasAttribute('aria-disabled')).toBe(false);

    await click('#user-roles-SECRETAIRE');
    expect(secretary.checked).toBe(false);
  });

  it('test_d69_a_role_is_required_and_focus_goes_to_the_first_one', async () => {
    await setup();
    await render();
    type('#user-last_name', 'Tazi');
    type('#user-first_name', 'Karim');
    type('#user-email', 'k.tazi@medicab.test');
    type('#user-password', PROVISIONAL);
    await click('[data-testid="form-save"]');

    expect(query(root, '#user-roles-error').textContent).toContain(fr.validation.required);
    expect(document.activeElement?.id).toBe('user-roles-MEDECIN');
  });

  it('test_d69_last_active_responsable_refusal_is_shown', async () => {
    await openAccount(aUser({ roles: ['MEDECIN', 'RESPONSABLE'] }));
    await click('[data-testid="change-roles"]');
    await click('#user-new-roles-RESPONSABLE');
    await click('[data-testid="roles-confirm"]');
    const message = 'Le cabinet doit garder un Responsable du cabinet actif.';
    backend
      .expectOne({ method: 'POST', url: '/api/users/u-1/roles' })
      .flush(
        { code: 'last_active_manager', message, fields: {} },
        { status: 400, statusText: 'Bad Request' },
      );
    await done();

    expect(failure).toHaveBeenCalledWith(message);
    expect(query(root, '[data-testid="user-role"]').textContent).toContain('Médecin + Responsable');
  });

  it('test_rg04_own_account_offers_neither_deactivation_nor_roles_change', async () => {
    await openAccount(aUser({ id: 'admin-1', roles: ['ADMIN'] }), 'admin-1');

    const ids = testIds();
    expect(ids).toContain('self-hint');
    expect(ids).not.toContain('action-deactivate');
    expect(ids).not.toContain('change-roles');
    expect(
      query<HTMLButtonElement>(root, '[data-testid="status-option"][data-value="inactive"]')
        .disabled,
    ).toBe(true);
  });

  it('test_rg04_last_active_admin_refusal_is_shown', async () => {
    await openAccount(aUser({ roles: ['ADMIN'] }));

    await click('[data-testid="action-deactivate"]');
    await click('[data-testid="action-confirm"]');
    const message = 'Impossible de désactiver le dernier administrateur actif.';
    backend
      .expectOne({ method: 'POST', url: '/api/users/u-1/deactivate' })
      .flush(
        { code: 'last_active_admin', message, fields: {} },
        { status: 400, statusText: 'Bad Request' },
      );
    await done();

    expect(failure).toHaveBeenCalledWith(message);
    expect(failure).toHaveBeenCalledTimes(1);
    expect(testIds()).toContain('action-deactivate');
  });

  it('test_rg26_stale_action_refreshes_the_account', async () => {
    await openAccount();

    await click('[data-testid="action-deactivate"]');
    await click('[data-testid="action-confirm"]');
    backend.expectOne({ method: 'POST', url: '/api/users/u-1/deactivate' }).flush(
      {
        code: 'stale_version',
        message: fr.errors.stale_version,
        fields: {},
        modified_by: 'Nadia Admin',
        modified_at: '2026-12-01T09:00:00Z',
      },
      { status: 409, statusText: 'Conflict' },
    );
    await done();

    expect(failure).toHaveBeenCalledWith(fr.errors.stale_version);
    expectGet('u-1').flush(aUser({ status: 'inactive', is_active: false, version: 5 }));
    await done();
    expect(testIds()).toContain('action-reactivate');
  });

  it('test_ef11_unknown_account_opens_the_404_page', async () => {
    await setup();
    await render('absent');
    expectGet('absent').flush(
      { code: 'not_found', message: 'Introuvable', fields: {} },
      { status: 404, statusText: 'Not Found' },
    );
    await done();

    expect(navigate).toHaveBeenCalledWith('/404', { skipLocationChange: true });
  });
});
