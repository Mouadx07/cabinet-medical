import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { Patient } from '../../core/api/models/patient';
import { settle } from '../../core/auth/testing/auth-fakes';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { shellProviders, signIn } from '../../shell/testing/shell-testing';
import { query } from '../../testing/dom';
import { PatientMergePage } from './patient-merge.page';
import { aPatient } from './testing/patients-fixtures';

const text = fr.pages.patients.merge;
const KEPT = aPatient();
const DUPLICATE = aPatient({
  id: 'p-2',
  file_number: 'P-2026-00098',
  cin: null,
  phone: '0661220845',
  version: 1,
});

describe('PatientMergePage (EF-16, RG-26)', () => {
  let backend: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;
  let success: ReturnType<typeof vi.spyOn>;
  let failure: ReturnType<typeof vi.spyOn>;
  let fixture: ComponentFixture<PatientMergePage>;
  let root: HTMLElement;

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...shellProviders()] });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn('SECRETAIRE');
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    success = vi.spyOn(TestBed.inject(NotificationService), 'success');
    failure = vi.spyOn(TestBed.inject(NotificationService), 'error');
  });

  afterEach(() => {
    backend.verify();
    vi.restoreAllMocks();
  });

  async function done(): Promise<void> {
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function render(keep?: string): Promise<void> {
    fixture = TestBed.createComponent(PatientMergePage);
    if (keep) {
      fixture.componentRef.setInput('keep', keep);
    }
    root = fixture.nativeElement as HTMLElement;
    await done();
  }

  function type(selector: string, value: string): void {
    const input = query<HTMLInputElement>(root, selector);
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  async function click(selector: string): Promise<void> {
    query<HTMLElement>(root, selector).click();
    await done();
  }

  /** Searches `term` in `slot` and picks the first result among `results`. */
  async function pick(slot: 0 | 1, term: string, results: Patient[]): Promise<void> {
    type(`[data-testid="merge-search-${slot}"]`, term);
    await click(`[data-testid="merge-search-submit-${slot}"]`);
    const request = backend.expectOne((r) => r.url === '/api/patients');
    expect(request.request.params.get('search')).toBe(term);
    request.flush({ count: results.length, results });
    await done();
    query<HTMLElement>(
      query(root, `[data-testid="merge-slot-${slot}"]`),
      '[data-testid="merge-result"]',
    ).click();
    await done();
  }

  async function openWithBoth(): Promise<void> {
    await render('p-1');
    backend.expectOne({ method: 'GET', url: '/api/patients/p-1' }).flush(KEPT);
    await done();
    await pick(1, 'amrani', [KEPT, DUPLICATE]);
  }

  it('test_ef16_keep_param_preselects_the_first_file', async () => {
    await render('p-1');
    backend.expectOne({ method: 'GET', url: '/api/patients/p-1' }).flush(KEPT);
    await done();
    expect(query(root, '[data-testid="merge-slot-0"]').textContent).toContain('P-2026-00012');
    expect(root.querySelector('[data-testid="merge-submit"]')).toBeNull();
  });

  it('test_ef16_search_leaves_out_the_other_chosen_file_and_shows_differences', async () => {
    await openWithBoth();

    const second = query(root, '[data-testid="merge-slot-1"]');
    expect(second.textContent).toContain('P-2026-00098');
    // The other chosen file was not offered as a result (KEPT filtered out).
    expect(second.textContent).not.toContain('P-2026-00012');
    expect(root.textContent).toContain(text.differs);
    expect(query<HTMLInputElement>(root, '[data-testid="merge-keep-0"]').checked).toBe(true);
  });

  it('test_ef16_merge_needs_explicit_confirmation_and_sends_both_versions', async () => {
    await openWithBoth();
    await click('[data-testid="merge-submit"]');

    const dialog = query(root, '[role="alertdialog"]');
    expect(query(dialog, '[data-testid="merge-confirm-body"]').textContent).toContain(
      text.confirmBody('P-2026-00098 (Youssef Amrani)', 'P-2026-00012 (Youssef Amrani)'),
    );

    // Not confirmed → nothing sent, error shown, focus on the box.
    await click('[data-testid="merge-confirm"]');
    expect(dialog.textContent).toContain(text.confirmRequired);
    expect(document.activeElement?.id).toBe('merge-confirm-check');
    backend.expectNone('/api/patients/p-1/merge');

    await click('[data-testid="merge-confirm-check"]');
    await click('[data-testid="merge-confirm"]');
    const request = backend.expectOne({ method: 'POST', url: '/api/patients/p-1/merge' });
    expect(request.request.body).toEqual({
      source_id: 'p-2',
      source_version: 1,
      version: 3,
      confirm: true,
    });
    request.flush(aPatient({ version: 4 }));
    await done();

    expect(success).toHaveBeenCalledWith(text.done('P-2026-00098', 'P-2026-00012'));
    expect(navigate).toHaveBeenCalledWith('/apps/patients/p-1');
    expect(fixture.componentInstance.canLeave()).toBe(true);
  });

  it('test_ef16_the_other_file_can_be_kept', async () => {
    await openWithBoth();
    await click('[data-testid="merge-keep-1"]');
    await click('[data-testid="merge-submit"]');
    await click('[data-testid="merge-confirm-check"]');
    await click('[data-testid="merge-confirm"]');

    const request = backend.expectOne({ method: 'POST', url: '/api/patients/p-2/merge' });
    expect(request.request.body).toEqual({
      source_id: 'p-1',
      source_version: 3,
      version: 1,
      confirm: true,
    });
    request.flush(DUPLICATE);
    await done();
  });

  it('test_ef16_refusal_is_shown_and_files_are_read_again', async () => {
    await openWithBoth();
    await click('[data-testid="merge-submit"]');
    await click('[data-testid="merge-confirm-check"]');
    await click('[data-testid="merge-confirm"]');

    backend.expectOne({ method: 'POST', url: '/api/patients/p-1/merge' }).flush(
      {
        code: 'merge_cin_conflict',
        message: 'Les deux fiches ont des CIN différentes.',
        fields: {},
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await done();
    expect(failure).toHaveBeenCalledWith('Les deux fiches ont des CIN différentes.');
    expect(root.querySelector('[role="alertdialog"]')).toBeNull();

    backend.expectOne({ method: 'GET', url: '/api/patients/p-1' }).flush(KEPT);
    await done();
    backend.expectOne({ method: 'GET', url: '/api/patients/p-2' }).flush(DUPLICATE);
    await done();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('test_ef16_no_result_message', async () => {
    await render();
    type('[data-testid="merge-search-0"]', 'personne');
    await click('[data-testid="merge-search-submit-0"]');
    backend.expectOne((r) => r.url === '/api/patients').flush({ count: 0, results: [] });
    await done();
    expect(query(root, '[data-testid="merge-no-result"]').textContent).toContain(text.noResult);
  });

  it('test_s9_4_leaving_with_two_files_chosen_asks_first', async () => {
    await render();
    expect(fixture.componentInstance.canLeave()).toBe(true);
    fixture.destroy();

    await openWithBoth();
    const answer = fixture.componentInstance.canLeave();
    await done();
    expect(root.textContent).toContain(text.leaveHeading);
    await click('[data-testid="merge-leave-confirm"]');
    await expect(answer).resolves.toBe(true);
  });
});
