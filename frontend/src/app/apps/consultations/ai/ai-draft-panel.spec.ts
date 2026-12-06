import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { settle } from '../../../core/auth/testing/auth-fakes';
import { NotificationService } from '../../../core/notifications/notification.service';
import { fr } from '../../../i18n/fr';
import { shellProviders, signIn } from '../../../shell/testing/shell-testing';
import { query } from '../../../testing/dom';
import { CONSULTATION_ID } from '../testing/consultation-fixtures';
import { AiActivity } from './ai-activity';
import { AcceptedSection, AiDraftPanel } from './ai-draft-panel';
import { aSoapDraft, aSoapDraftResponse } from './testing/soap-draft-fixtures';

const ai = fr.pages.consultations.ai;
const URL = `/api/consultations/${CONSULTATION_ID}/ai/soap-draft`;
const NOTES = 'Anamnèse : Céphalées matinales';

describe('AiDraftPanel (IA-F1, IA-03, IA-04, IA-06, RG-19, D-42)', () => {
  let backend: HttpTestingController;
  let fixture: ComponentFixture<AiDraftPanel>;
  let root: HTMLElement;
  let accepted: AcceptedSection[];
  let success: ReturnType<typeof vi.spyOn>;

  async function done(): Promise<void> {
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function setup(options: { notes?: string; editable?: boolean } = {}): Promise<void> {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...shellProviders()] });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn('MEDECIN');
    success = vi.spyOn(TestBed.inject(NotificationService), 'success');
    fixture = TestBed.createComponent(AiDraftPanel);
    fixture.componentRef.setInput('consultationId', CONSULTATION_ID);
    fixture.componentRef.setInput('notes', options.notes ?? NOTES);
    fixture.componentRef.setInput('editable', options.editable ?? true);
    accepted = [];
    fixture.componentInstance.accepted.subscribe((section) => accepted.push(section));
    root = fixture.nativeElement as HTMLElement;
    await done();
  }

  function el<T extends HTMLElement = HTMLElement>(testId: string): T {
    return query<T>(root, `[data-testid="${testId}"]`);
  }

  function has(testId: string): boolean {
    return root.querySelector(`[data-testid="${testId}"]`) !== null;
  }

  async function click(testId: string): Promise<void> {
    el<HTMLButtonElement>(testId).click();
    await done();
  }

  async function generate(): Promise<TestRequest> {
    await click('ai-generate');
    return backend.expectOne({ method: 'POST', url: URL });
  }

  /** Generates and answers with `response`. */
  async function draft(response = aSoapDraftResponse()): Promise<void> {
    (await generate()).flush(response);
    await done();
  }

  afterEach(() => {
    vi.useRealTimers();
    backend.verify();
  });

  it('test_ia06_progress_with_elapsed_time_then_the_draft_section_by_section', async () => {
    await setup();
    expect(el('ai-generate').textContent).toContain(ai.generate);
    const request = await generate();
    expect(request.request.body).toEqual({ notes: NOTES });
    expect(el('ai-pending').textContent).toContain(ai.pending);
    expect(el('ai-pending').querySelector('[role="progressbar"]')).not.toBeNull();
    vi.advanceTimersByTime(3000);
    await done();
    expect(el('ai-elapsed').textContent).toContain('3 s écoulées');
    expect(has('ai-generate')).toBe(false);

    request.flush(aSoapDraftResponse());
    await done();
    expect(has('ai-pending')).toBe(false);
    expect(el('ai-draft-badge').textContent).toContain(ai.draftBadge);
    expect(root.textContent).toContain(ai.draftHeading);
    for (const section of ['subjectif', 'objectif', 'analyse', 'plan']) {
      expect(el(`ai-section-${section}`).dataset['state']).toBe('pending');
    }
    expect(el('ai-text-analyse').textContent).toContain('HTA insuffisamment contrôlée.');
    expect(el('ai-constantes').textContent).toContain('TA 145/92 mmHg, FC 78 bpm');
    expect(el('ai-missing').textContent).toContain('Glycémie');
    expect(el('ai-warnings').textContent).toContain('« MAPA ? »');
    expect(el('ai-progress').textContent).toContain('0 / 4 acceptée');
    expect(el('ai-footer').textContent).toMatch(
      // No model name or other technical words in the footer (D-61).
      /^\s*Généré localement sur le serveur du cabinet · [\d,]+ s · aucune donnée identifiante envoyée\s*$/,
    );
  });

  it('test_ia06_cancel_aborts_the_request_and_keeps_nothing', async () => {
    await setup();
    const request = await generate();
    await click('ai-cancel');
    expect(request.cancelled).toBe(true);
    expect(has('ai-pending')).toBe(false);
    expect(el('ai-notice').textContent).toContain(ai.cancelled);
    expect(has('ai-generate')).toBe(true);
    expect(accepted).toEqual([]);
  });

  it('test_ia04_unavailable_shows_the_message_and_retry', async () => {
    await setup();
    (await generate()).flush(
      { code: 'ai_unavailable', message: 'Assistant indisponible, vos notes sont conservées.' },
      { status: 503, statusText: 'Service Unavailable' },
    );
    await done();
    expect(el('ai-error').getAttribute('role')).toBe('alert');
    expect(el('ai-error').textContent).toContain(
      'Assistant indisponible, vos notes sont conservées.',
    );
    expect(accepted).toEqual([]);
    await click('ai-retry');
    backend.expectOne({ method: 'POST', url: URL }).flush(aSoapDraftResponse());
    await done();
    expect(has('ai-error')).toBe(false);
    expect(has('ai-section-subjectif')).toBe(true);
  });

  it('test_ia04_network_failure_falls_back_to_the_unavailable_message', async () => {
    await setup();
    (await generate()).error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown' });
    await done();
    expect(el('ai-error').textContent).toContain(ai.unavailable);
  });

  it('test_ia08_throttled_call_shows_the_server_message', async () => {
    await setup();
    (await generate()).flush(
      { code: 'throttled', message: 'Trop de demandes. Réessayez dans 30 secondes.' },
      { status: 429, statusText: 'Too Many Requests' },
    );
    await done();
    expect(el('ai-error').textContent).toContain('Trop de demandes. Réessayez dans 30 secondes.');
  });

  it('test_ia_f1_generate_needs_notes', async () => {
    await setup({ notes: '   ' });
    expect(el<HTMLButtonElement>('ai-generate').disabled).toBe(true);
    expect(root.textContent).toContain(ai.notesNeeded);
    el<HTMLButtonElement>('ai-generate').click();
    backend.expectNone({ method: 'POST', url: URL });
  });

  it('test_rg19_accept_emits_the_section_for_its_field_and_tints_the_card', async () => {
    await setup();
    await draft();
    await click('ai-accept-subjectif');
    expect(accepted).toEqual([
      {
        section: 'subjectif',
        field: 'anamnesis',
        text: 'Céphalées matinales depuis une semaine, sans douleur thoracique.',
      },
    ]);
    expect(el('ai-section-subjectif').dataset['state']).toBe('accepted');
    expect(el('ai-section-subjectif').className).toContain('bg-success-tint');
    expect(el('ai-state-subjectif').textContent).toContain(ai.stateAccepted);
    expect(has('ai-accept-subjectif')).toBe(false);
    expect(el('ai-progress').textContent).toContain('1 / 4 acceptée');
    expect(query(root, '[role="progressbar"]').getAttribute('aria-valuenow')).toBe('1');
    expect(success).toHaveBeenCalledWith(ai.acceptedToast('Anamnèse'));
  });

  it('test_rg19_modify_then_accept_emits_the_edited_text', async () => {
    await setup();
    await draft();
    await click('ai-modify-plan');
    const area = el<HTMLTextAreaElement>('ai-edit-plan');
    expect(area.value).toContain('Bilan rénal');
    area.value = 'Bilan rénal. MAPA.';
    area.dispatchEvent(new Event('input'));
    await done();
    await click('ai-accept-plan');
    expect(accepted).toEqual([{ section: 'plan', field: 'plan', text: 'Bilan rénal. MAPA.' }]);
    expect(has('ai-edit-plan')).toBe(false);
  });

  it('test_rg19_cancel_edit_keeps_the_section_pending', async () => {
    await setup();
    await draft();
    await click('ai-modify-plan');
    await click('ai-cancel-edit-plan');
    expect(has('ai-edit-plan')).toBe(false);
    expect(el('ai-section-plan').dataset['state']).toBe('pending');
    expect(accepted).toEqual([]);
  });

  it('test_rg19_reject_tints_the_card_and_can_be_undone', async () => {
    await setup();
    await draft();
    await click('ai-reject-analyse');
    expect(el('ai-section-analyse').dataset['state']).toBe('rejected');
    expect(el('ai-section-analyse').className).toContain('bg-surface-muted');
    expect(el('ai-state-analyse').textContent).toContain(ai.stateRejected);
    expect(accepted).toEqual([]);
    await click('ai-undo-analyse');
    expect(el('ai-section-analyse').dataset['state']).toBe('pending');
  });

  it('test_ia_f1_null_section_says_nothing_in_the_notes_and_cannot_be_accepted', async () => {
    await setup();
    await draft(aSoapDraftResponse(aSoapDraft({ analyse: null })));
    expect(el('ai-text-analyse').textContent).toContain(ai.nothing);
    expect(el<HTMLButtonElement>('ai-accept-analyse').disabled).toBe(true);
    expect(el<HTMLButtonElement>('ai-modify-analyse').disabled).toBe(true);
    expect(el('ai-progress').textContent).toContain('0 / 3 acceptée');
  });

  it('test_ia03_no_action_when_not_editable', async () => {
    await setup({ editable: false });
    expect(has('ai-generate')).toBe(false);
    expect(el('ai-read-only').textContent).toContain(ai.readOnly);
    backend.expectNone({ method: 'POST', url: URL });
  });

  it('test_ia03_draft_actions_disappear_once_the_consultation_is_locked', async () => {
    await setup();
    await draft();
    fixture.componentRef.setInput('editable', false);
    await done();
    expect(has('ai-accept-subjectif')).toBe(false);
    expect(has('ai-generate')).toBe(false);
    expect(has('ai-section-subjectif')).toBe(true);
  });

  it('test_ia_f1_new_draft_replaces_the_previous_one', async () => {
    await setup();
    await draft();
    await click('ai-reject-plan');
    expect(el('ai-generate').textContent).toContain(ai.regenerate);
    (await generate()).flush(aSoapDraftResponse());
    await done();
    expect(el('ai-section-plan').dataset['state']).toBe('pending');
  });

  it('test_d61_generate_waits_while_the_record_summary_runs', async () => {
    await setup();
    const activity = TestBed.inject(AiActivity);
    activity.start('summary');
    await done();

    const button = el<HTMLButtonElement>('ai-generate');
    expect(button.disabled).toBe(true);
    expect(el('ai-busy').textContent).toContain(ai.busy);
    expect(button.getAttribute('aria-describedby')).toBe('ai-busy');
    button.click();
    backend.expectNone({ method: 'POST', url: URL });

    activity.stop('summary');
    await done();
    expect(el<HTMLButtonElement>('ai-generate').disabled).toBe(false);
    expect(has('ai-busy')).toBe(false);
  });

  it('test_d61_draft_holds_the_assistant_until_it_ends_or_is_cancelled', async () => {
    await setup();
    const activity = TestBed.inject(AiActivity);
    const request = await generate();
    expect(activity.running()).toBe('draft');
    request.flush(aSoapDraftResponse());
    await done();
    expect(activity.running()).toBeNull();

    await generate();
    expect(activity.running()).toBe('draft');
    await click('ai-cancel');
    expect(activity.running()).toBeNull();
  });
});
