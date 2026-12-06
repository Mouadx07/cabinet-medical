import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import { settle } from '../../../core/auth/testing/auth-fakes';
import { fr } from '../../../i18n/fr';
import { shellProviders, signIn } from '../../../shell/testing/shell-testing';
import { query } from '../../../testing/dom';
import { CONSULTATION_ID } from '../testing/consultation-fixtures';
import { DictationButton } from './dictation-button';

const text = fr.pages.consultations.dictation;
const URL = `/api/consultations/${CONSULTATION_ID}/ai/transcribe`;

/** Minimal MediaRecorder: `stop()` delivers one chunk then fires `onstop`, like browsers. */
class FakeRecorder {
  static instances: FakeRecorder[] = [];
  static isTypeSupported = (type: string): boolean => type.startsWith('audio/webm');
  state: 'inactive' | 'recording' = 'inactive';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  readonly mimeType: string;

  constructor(
    readonly stream: unknown,
    readonly options: { mimeType?: string; audioBitsPerSecond?: number },
  ) {
    this.mimeType = options.mimeType ?? '';
    FakeRecorder.instances.push(this);
  }

  start(): void {
    this.state = 'recording';
  }

  stop(): void {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob([FakeRecorder.chunk], { type: this.mimeType }) });
    this.onstop?.();
  }

  static chunk = 'fake opus bytes';
}

describe('DictationButton (T-51, M-15, IA-F2, IA-10, IA-04)', () => {
  let backend: HttpTestingController;
  let fixture: ComponentFixture<DictationButton>;
  let root: HTMLElement;
  let emitted: string[];
  let track: { stop: ReturnType<typeof vi.fn> };
  let getUserMedia: ReturnType<typeof vi.fn>;

  async function done(): Promise<void> {
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function installMedia(options: { recorder?: boolean; failure?: string } = {}): void {
    track = { stop: vi.fn() };
    getUserMedia = vi.fn(() =>
      options.failure
        ? Promise.reject(new DOMException('refused', options.failure))
        : Promise.resolve({ getTracks: () => [track] }),
    );
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
    if (options.recorder !== false) vi.stubGlobal('MediaRecorder', FakeRecorder);
  }

  async function setup(options: { recorder?: boolean; failure?: string } = {}): Promise<void> {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    FakeRecorder.instances = [];
    FakeRecorder.chunk = 'fake opus bytes';
    installMedia(options);
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...shellProviders()] });
    vi.spyOn(TestBed.inject(MessageService), 'add');
    backend = TestBed.inject(HttpTestingController);
    await signIn('MEDECIN');
    fixture = TestBed.createComponent(DictationButton);
    fixture.componentRef.setInput('consultationId', CONSULTATION_ID);
    fixture.componentRef.setInput('targetLabel', 'Anamnèse');
    emitted = [];
    fixture.componentInstance.transcribed.subscribe((value) => emitted.push(value));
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

  async function record(): Promise<void> {
    await click('dictation-start');
    expect(has('dictation-recording')).toBe(true);
  }

  async function stopAndSend(): Promise<TestRequest> {
    await click('dictation-stop');
    return backend.expectOne({ method: 'POST', url: URL });
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'mediaDevices');
    backend.verify();
  });

  it('test_ia_f2_records_with_a_live_indicator_then_emits_the_text', async () => {
    await setup();
    const start = el<HTMLButtonElement>('dictation-start');
    expect(start.textContent).toContain(text.start);
    expect(start.getAttribute('aria-label')).toBe(text.startLabel('Anamnèse'));

    await record();
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    const [recorder] = FakeRecorder.instances;
    expect(recorder.options).toEqual({
      mimeType: 'audio/webm;codecs=opus',
      audioBitsPerSecond: 32000,
    });
    expect(el('dictation-recording').textContent).toContain(text.recording('0:00'));
    vi.advanceTimersByTime(12_000);
    await done();
    expect(el('dictation-recording').textContent).toContain(text.recording('0:12'));
    expect(has('dictation-start')).toBe(false);

    const request = await stopAndSend();
    expect(request.request.headers.get('Content-Type')).toBe('application/octet-stream');
    const body = request.request.body as Blob;
    expect(body).toBeInstanceOf(Blob);
    expect(body.size).toBe('fake opus bytes'.length);
    expect(track.stop).toHaveBeenCalled(); // the microphone is released at once
    await done();
    expect(el('dictation-transcribing').textContent).toContain(text.transcribing);
    expect(el<HTMLButtonElement>('dictation-start').disabled).toBe(true);

    request.flush({ text: '  Céphalées matinales depuis une semaine.  ', audio_seconds: 12 });
    await done();
    expect(emitted).toEqual(['Céphalées matinales depuis une semaine.']);
    expect(has('dictation-transcribing')).toBe(false);
    expect(el<HTMLButtonElement>('dictation-start').disabled).toBe(false);
  });

  it('test_ia10_recording_stops_by_itself_after_60_seconds', async () => {
    await setup();
    await record();

    vi.advanceTimersByTime(59_000);
    await done();
    backend.expectNone(URL);
    expect(has('dictation-recording')).toBe(true);

    vi.advanceTimersByTime(1_000);
    await done();
    const request = backend.expectOne({ method: 'POST', url: URL });
    expect(has('dictation-recording')).toBe(false);
    request.flush({ text: 'Fin.', audio_seconds: 60 });
    await done();
    expect(emitted).toEqual(['Fin.']);
  });

  it('test_ia10_audio_is_never_kept_in_browser_storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    await setup();
    await record();
    (await stopAndSend()).flush({ text: 'Texte.', audio_seconds: 2 });
    await done();

    expect(setItem).not.toHaveBeenCalled();
  });

  it('test_ia_f2_nothing_heard_shows_a_notice_and_emits_nothing', async () => {
    await setup();
    await record();
    (await stopAndSend()).flush({ text: '   ', audio_seconds: 3 });
    await done();

    expect(emitted).toEqual([]);
    expect(el('dictation-notice').textContent).toContain(text.nothingHeard);
  });

  it('test_ia_f2_empty_recording_is_not_sent', async () => {
    await setup();
    FakeRecorder.chunk = '';
    await record();
    await click('dictation-stop');

    backend.expectNone(URL);
    expect(el('dictation-notice').textContent).toContain(text.nothingHeard);
  });

  it.each([
    ['NotAllowedError', text.micDenied],
    ['NotFoundError', text.micMissing],
    ['NotReadableError', text.micUnavailable],
  ])('test_ia_f2_microphone_%s_shows_a_french_message', async (failure, message) => {
    await setup({ failure });
    await click('dictation-start');

    expect(el('dictation-error').textContent).toContain(message);
    expect(el('dictation-error').getAttribute('role')).toBe('alert');
    expect(has('dictation-recording')).toBe(false);
    expect(el<HTMLButtonElement>('dictation-start').disabled).toBe(false);
  });

  it('test_ia_f2_unsupported_browser_disables_the_button_with_a_hint', async () => {
    await setup({ recorder: false });

    expect(el<HTMLButtonElement>('dictation-start').disabled).toBe(true);
    expect(el('dictation-unsupported').textContent).toContain(text.unsupported);
  });

  it('test_ia04_ai_failure_shows_the_server_message_and_emits_nothing', async () => {
    await setup();
    await record();
    (await stopAndSend()).flush(
      {
        code: 'ai_unavailable',
        message: 'Assistant indisponible, vos notes sont conservées.',
        fields: {},
      },
      { status: 503, statusText: 'Service Unavailable' },
    );
    await done();

    expect(emitted).toEqual([]);
    expect(el('dictation-error').textContent).toContain(
      'Assistant indisponible, vos notes sont conservées.',
    );
    expect(el<HTMLButtonElement>('dictation-start').disabled).toBe(false);
  });

  it('test_ia10_refused_recording_shows_the_audio_message', async () => {
    await setup();
    await record();
    (await stopAndSend()).flush(
      {
        code: 'audio_too_long',
        message: 'La dictée dépasse 60 secondes. Dictez en plusieurs fois.',
        fields: {},
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await done();

    expect(el('dictation-error').textContent).toContain('La dictée dépasse 60 secondes.');
  });

  it('test_ia04_network_failure_shows_the_generic_message', async () => {
    await setup();
    await record();
    (await stopAndSend()).error(new ProgressEvent('error'));
    await done();

    expect(el('dictation-error').textContent).toContain(fr.pages.consultations.ai.unavailable);
  });

  it('test_ia10_leaving_while_recording_sends_nothing_and_releases_the_microphone', async () => {
    await setup();
    await record();

    fixture.destroy();

    backend.expectNone(URL);
    expect(track.stop).toHaveBeenCalled();
    expect(FakeRecorder.instances[0].state).toBe('inactive');
  });

  it('test_ia_f2_a_new_dictation_clears_the_previous_error', async () => {
    await setup();
    await record();
    (await stopAndSend()).flush(
      { code: 'ai_timeout', message: 'L’assistant n’a pas répondu à temps.', fields: {} },
      { status: 504, statusText: 'Gateway Timeout' },
    );
    await done();
    expect(has('dictation-error')).toBe(true);

    await record();
    expect(has('dictation-error')).toBe(false);
    (await stopAndSend()).flush({ text: 'Reprise.', audio_seconds: 1 });
    await done();
    expect(emitted).toEqual(['Reprise.']);
  });
});
