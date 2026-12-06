import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { settle } from '../../../core/auth/testing/auth-fakes';
import { PatientSummaryResponse } from '../../../core/api/models/patient-summary-response';
import { fr } from '../../../i18n/fr';
import { shellProviders, signIn } from '../../../shell/testing/shell-testing';
import { query } from '../../../testing/dom';
import { CONSULTATION_ID } from '../testing/consultation-fixtures';
import { AiActivity } from './ai-activity';
import { PatientSummaryPanel } from './patient-summary-panel';

const summary = fr.pages.consultations.summary;
const URL = `/api/consultations/${CONSULTATION_ID}/ai/summary`;
const RECENT = '11111111-1111-4111-8111-111111111111';
const OLDER = '22222222-2222-4222-8222-222222222222';

function aSummary(overrides: Partial<PatientSummaryResponse> = {}): PatientSummaryResponse {
  return {
    sentences: [
      {
        text: 'HTA équilibrée sous amlodipine.',
        sources: [{ id: RECENT, date: '2026-11-02' }],
      },
      {
        text: 'Pneumopathie droite traitée en juin.',
        sources: [
          { id: OLDER, date: '2026-06-14' },
          { id: RECENT, date: '2026-11-02' },
        ],
      },
    ],
    consultations_count: 2,
    model: 'qwen2.5:7b',
    prompt_version: 'summary_v1',
    ...overrides,
  };
}

describe('PatientSummaryPanel (IA-F3, M-16, IA-04, IA-06, RG-19)', () => {
  let backend: HttpTestingController;
  let fixture: ComponentFixture<PatientSummaryPanel>;
  let root: HTMLElement;

  async function done(): Promise<void> {
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function setup(): Promise<void> {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...shellProviders()] });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn('MEDECIN');
    fixture = TestBed.createComponent(PatientSummaryPanel);
    fixture.componentRef.setInput('consultationId', CONSULTATION_ID);
    root = fixture.nativeElement as HTMLElement;
    await done();
  }

  function el<T extends HTMLElement = HTMLElement>(testId: string): T {
    return query<T>(root, `[data-testid="${testId}"]`);
  }

  function all(testId: string): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`));
  }

  function has(testId: string): boolean {
    return root.querySelector(`[data-testid="${testId}"]`) !== null;
  }

  async function generate(): Promise<TestRequest> {
    el<HTMLButtonElement>('summary-generate').click();
    await done();
    const request = backend.expectOne({ method: 'POST', url: URL });
    expect(request.request.body).toBeNull(); // nothing from the browser but the id
    return request;
  }

  beforeEach(setup);

  afterEach(() => {
    backend.verify();
    vi.useRealTimers();
  });

  it('test_iaf3_idle_explains_and_requests_nothing', () => {
    expect(root.getAttribute('data-testid')).toBe('summary-panel');
    expect(root.textContent).toContain(summary.heading);
    expect(root.textContent).toContain(summary.body);
    expect(el('summary-generate').textContent).toContain(summary.generate);
    expect(has('summary-badge')).toBe(false);
  });

  it('test_iaf3_every_sentence_links_to_its_source_consultations_with_the_draft_label', async () => {
    (await generate()).flush(aSummary());
    await done();

    expect(el('summary-badge').textContent).toContain(summary.badge);
    const sentences = all('summary-sentence');
    expect(sentences).toHaveLength(2);
    expect(sentences[0].textContent).toContain('HTA équilibrée sous amlodipine.');
    const first = query<HTMLAnchorElement>(sentences[0], '[data-testid="summary-source"]');
    expect(first.textContent?.trim()).toBe('Consultation du 02/11/2026');
    expect(first.getAttribute('href')).toBe(`/apps/consultations/${RECENT}`);
    expect(first.getAttribute('aria-label')).toBe(summary.openSource('02/11/2026'));
    const second = Array.from(
      sentences[1].querySelectorAll<HTMLAnchorElement>('[data-testid="summary-source"]'),
    );
    expect(sentences[0].textContent).toContain('Source :');
    expect(sentences[1].textContent).toContain('Sources :');
    expect(second.map((link) => link.getAttribute('href'))).toEqual([
      `/apps/consultations/${OLDER}`,
      `/apps/consultations/${RECENT}`,
    ]);
    expect(el('summary-check').textContent).toContain(summary.check);
    // No model name or other technical words in the footer (D-61).
    expect(el('summary-footer').textContent).not.toContain('qwen2.5:7b');
    expect(el('summary-footer').textContent).toContain('2 consultations lues');
    expect(el('summary-generate').textContent).toContain(summary.regenerate);
  });

  it('test_iaf3_no_finalized_consultation_shows_the_empty_state', async () => {
    (await generate()).flush(
      aSummary({ sentences: [], consultations_count: 0, model: null, prompt_version: null }),
    );
    await done();

    expect(el('summary-empty').textContent).toContain(summary.empty);
    expect(has('summary-sentence')).toBe(false);
    expect(has('summary-badge')).toBe(false);
    expect(has('summary-footer')).toBe(false);
  });

  it('test_ia06_pending_shows_the_elapsed_time_then_the_summary', async () => {
    const request = await generate();
    expect(el('summary-pending').getAttribute('role')).toBe('status');
    expect(has('summary-generate')).toBe(false);
    vi.advanceTimersByTime(2000);
    await done();
    expect(el('summary-elapsed').textContent).toContain('2 s écoulées');

    request.flush(aSummary());
    await done();
    expect(has('summary-pending')).toBe(false);
    expect(all('summary-sentence')).toHaveLength(2);
  });

  it('test_ia06_cancel_aborts_the_request', async () => {
    const request = await generate();
    el<HTMLButtonElement>('summary-cancel').click();
    await done();

    expect(request.cancelled).toBe(true);
    expect(el('summary-notice').textContent).toContain(summary.cancelled);
    expect(has('summary-sentence')).toBe(false);
  });

  it('test_ia04_unavailable_shows_the_message_and_retry', async () => {
    (await generate()).flush(
      {
        code: 'ai_unavailable',
        message: 'Assistant indisponible, vos notes sont conservées.',
        fields: {},
      },
      { status: 503, statusText: 'Service Unavailable' },
    );
    await done();

    expect(el('summary-error').getAttribute('role')).toBe('alert');
    expect(el('summary-error').textContent).toContain(
      'Assistant indisponible, vos notes sont conservées.',
    );
    el<HTMLButtonElement>('summary-retry').click();
    await done();
    backend.expectOne({ method: 'POST', url: URL }).flush(aSummary());
    await done();
    expect(has('summary-error')).toBe(false);
    expect(all('summary-sentence')).toHaveLength(2);
  });

  it('test_ia04_network_failure_falls_back_to_the_unavailable_message', async () => {
    (await generate()).error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown' });
    await done();

    expect(el('summary-error').textContent).toContain(summary.unavailable);
  });

  it('test_ia08_throttled_call_shows_the_server_message', async () => {
    (await generate()).flush(
      { code: 'throttled', message: 'Trop de demandes. Réessayez dans 30 secondes.', fields: {} },
      { status: 429, statusText: 'Too Many Requests' },
    );
    await done();

    expect(el('summary-error').textContent).toContain(
      'Trop de demandes. Réessayez dans 30 secondes.',
    );
  });

  it('test_d61_generate_waits_while_the_soap_draft_runs', async () => {
    const activity = TestBed.inject(AiActivity);
    activity.start('draft');
    await done();

    const button = el<HTMLButtonElement>('summary-generate');
    expect(button.disabled).toBe(true);
    expect(el('summary-busy').textContent).toContain(summary.busy);
    expect(button.getAttribute('aria-describedby')).toBe('summary-busy');
    button.click();
    backend.expectNone({ method: 'POST', url: URL });

    activity.stop('draft');
    await done();
    expect(el<HTMLButtonElement>('summary-generate').disabled).toBe(false);
    expect(has('summary-busy')).toBe(false);
  });

  it('test_d61_summary_holds_the_assistant_until_it_ends', async () => {
    const activity = TestBed.inject(AiActivity);
    const request = await generate();
    expect(activity.running()).toBe('summary');

    request.flush(aSummary());
    await done();
    expect(activity.running()).toBeNull();
  });

  it('test_d61_cancel_and_failure_free_the_assistant', async () => {
    const activity = TestBed.inject(AiActivity);
    await generate();
    el<HTMLButtonElement>('summary-cancel').click();
    await done();
    expect(activity.running()).toBeNull();

    (await generate()).flush(
      { code: 'ai_busy', message: 'L’assistant traite déjà une autre demande.', fields: {} },
      { status: 503, statusText: 'Service Unavailable' },
    );
    await done();
    expect(activity.running()).toBeNull();
    expect(el('summary-error').textContent).toContain('L’assistant traite déjà une autre demande.');
  });
});
