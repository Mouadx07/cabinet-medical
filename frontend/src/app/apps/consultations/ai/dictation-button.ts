import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { LucideCircleStop, LucideMic } from '@lucide/angular';
import { Subscription } from 'rxjs';

import { Api } from '../../../core/api/api';
import { consultationsAiTranscribe } from '../../../core/api/functions';
import { asApiError } from '../../../core/http/api-error';
import { silentErrors } from '../../../core/http/http-context';
import { fr } from '../../../i18n/fr';
import { SPINNER_CLASS } from '../../../ui/buttons/button-classes';
import {
  DICTATION_AUDIO_CONSTRAINTS,
  DICTATION_BITS_PER_SECOND,
  DICTATION_MAX_SECONDS,
  clockLabel,
  recordingMimeType,
} from './dictation.model';

const text = fr.pages.consultations.dictation;

type Phase = 'idle' | 'starting' | 'recording' | 'transcribing';

const AUDIO_UPLOAD_TYPE = 'application/octet-stream';

const BUTTON =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-control px-3 text-13 font-semibold ' +
  'transition-colors duration-fast disabled:cursor-not-allowed disabled:opacity-50';
const DICTATE_CLASS = `${BUTTON} bg-accent-tint text-text hover:bg-surface-muted`;
const STOP_CLASS = `${BUTTON} border border-danger bg-surface text-danger hover:bg-danger-tint`;

/** The browser can record audio (MediaRecorder + getUserMedia, secure context). */
export function dictationSupported(): boolean {
  return (
    typeof MediaRecorder !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function'
  );
}

/**
 * « Dicter » (T-51, M-15, IA-F2, D-42 accent tint): records the microphone with MediaRecorder,
 * shows a live indicator with the elapsed time, stops on « Arrêter la dictée » or by itself
 * after 60 s (D-59), then sends the recording through Django (never to the AI service
 * directly) and emits the French text for the workspace to insert at the cursor. The audio
 * lives in memory only and is dropped after the call (IA-10): nothing is stored in the
 * browser. A failure shows a French message; the notes are never touched (IA-04).
 */
@Component({
  selector: 'mc-dictation-button',
  imports: [LucideMic, LucideCircleStop],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-testid': 'dictation', class: 'ml-auto flex flex-wrap items-center gap-2' },
  template: `
    @if (phase() === 'recording') {
      <span
        data-testid="dictation-recording"
        class="inline-flex items-center gap-2 text-13 font-medium text-danger tabular-nums"
      >
        <span
          class="size-2.5 rounded-pill bg-danger motion-safe:animate-pulse"
          aria-hidden="true"
        ></span>
        {{ recordingLabel() }}
      </span>
      <button
        type="button"
        data-testid="dictation-stop"
        [class]="stopClass"
        [attr.aria-describedby]="'dictation-limit'"
        (click)="stop()"
      >
        <svg lucideCircleStop [size]="15" aria-hidden="true"></svg>
        {{ text.stop }}
      </button>
      <span id="dictation-limit" class="sr-only">{{ text.limit }}</span>
    } @else {
      @if (phase() === 'transcribing') {
        <span
          data-testid="dictation-transcribing"
          class="inline-flex items-center gap-2 text-13 text-text-muted"
        >
          <span [class]="spinnerClass" aria-hidden="true"></span>
          {{ text.transcribing }}
        </span>
      }
      <button
        type="button"
        data-testid="dictation-start"
        [class]="dictateClass"
        [disabled]="!supported || phase() !== 'idle'"
        [attr.aria-label]="text.startLabel(targetLabel())"
        [attr.aria-describedby]="supported ? 'dictation-privacy' : 'dictation-unsupported'"
        [title]="supported ? text.privacy : text.unsupported"
        (click)="start()"
      >
        <svg lucideMic [size]="15" aria-hidden="true"></svg>
        {{ text.start }}
      </button>
      <span id="dictation-privacy" class="sr-only">{{ text.privacy }}</span>
      @if (!supported) {
        <span
          id="dictation-unsupported"
          data-testid="dictation-unsupported"
          class="w-full text-12 text-text-muted"
          >{{ text.unsupported }}</span
        >
      }
    }
    <p class="sr-only" aria-live="polite">{{ liveStatus() }}</p>
    @if (error(); as message) {
      <p data-testid="dictation-error" role="alert" class="w-full text-13 text-danger">
        {{ message }}
      </p>
    }
    @if (notice(); as message) {
      <p data-testid="dictation-notice" role="status" class="w-full text-13 text-text-muted">
        {{ message }}
      </p>
    }
  `,
})
export class DictationButton implements OnDestroy {
  readonly consultationId = input.required<string>();
  /** Name of the field that will receive the text, for the button's accessible name. */
  readonly targetLabel = input.required<string>();
  /** The French text, for the workspace to insert at the cursor (RG-19: then autosaved). */
  readonly transcribed = output<string>();

  protected readonly text = text;
  protected readonly dictateClass = DICTATE_CLASS;
  protected readonly stopClass = STOP_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly supported = dictationSupported();

  private readonly api = inject(Api);
  private readonly http = inject(HttpClient);

  protected readonly phase = signal<Phase>('idle');
  protected readonly elapsed = signal(0);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly recordingLabel = computed(() => text.recording(clockLabel(this.elapsed())));
  protected readonly liveStatus = computed(() => {
    switch (this.phase()) {
      case 'recording':
        return text.recordingLive;
      case 'transcribing':
        return text.transcribing;
      default:
        return '';
    }
  });

  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private request: Subscription | null = null;
  private destroyed = false;

  ngOnDestroy(): void {
    this.destroyed = true;
    this.discard();
    this.request?.unsubscribe();
    this.request = null;
  }

  /** « Dicter »: asks for the microphone, then records. */
  async start(): Promise<void> {
    if (!this.supported || this.phase() !== 'idle') return;
    this.phase.set('starting');
    this.error.set(null);
    this.notice.set(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: DICTATION_AUDIO_CONSTRAINTS });
    } catch (failure: unknown) {
      this.phase.set('idle');
      this.error.set(micMessage(failure));
      return;
    }
    if (this.destroyed) {
      stopTracks(stream);
      return;
    }
    this.stream = stream;
    this.chunks = [];
    const mimeType = recordingMimeType((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      audioBitsPerSecond: DICTATION_BITS_PER_SECOND,
    });
    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data.size > 0) this.chunks.push(event.data);
    };
    // The generated client sends a Blob with its own type as Content-Type; the API takes raw
    // bytes (`application/octet-stream`) and finds the container (WebM, Ogg, MP4) itself.
    recorder.onstop = () => this.send(new Blob(this.chunks, { type: AUDIO_UPLOAD_TYPE }));
    this.recorder = recorder;
    recorder.start();
    this.elapsed.set(0);
    this.phase.set('recording');
    this.timer = setInterval(() => {
      this.elapsed.update((seconds) => seconds + 1);
      if (this.elapsed() >= DICTATION_MAX_SECONDS) this.stop();
    }, 1000);
  }

  /** « Arrêter la dictée » (or the 60 s limit): the recording is sent for transcription. */
  stop(): void {
    if (this.phase() !== 'recording' || !this.recorder) return;
    this.phase.set('transcribing');
    this.clearTimer();
    this.recorder.stop();
    this.releaseMicrophone();
  }

  private send(audio: Blob): void {
    this.recorder = null;
    this.chunks = [];
    if (this.destroyed) return;
    if (audio.size === 0) {
      this.phase.set('idle');
      this.notice.set(text.nothingHeard);
      return;
    }
    this.request = consultationsAiTranscribe(
      this.http,
      this.api.rootUrl,
      { id: this.consultationId(), body: audio },
      silentErrors(),
    ).subscribe({
      next: (answer) => {
        this.request = null;
        this.phase.set('idle');
        const spoken = answer.body.text.trim();
        if (!spoken) {
          this.notice.set(text.nothingHeard);
          return;
        }
        this.transcribed.emit(spoken);
      },
      error: (failure: unknown) => {
        this.request = null;
        this.phase.set('idle');
        this.error.set(failureMessage(failure));
      },
    });
  }

  /** Leaves the screen while recording: nothing is sent, the microphone is released. */
  private discard(): void {
    this.clearTimer();
    if (this.recorder) {
      this.recorder.ondataavailable = null;
      this.recorder.onstop = null;
      if (this.recorder.state !== 'inactive') this.recorder.stop();
      this.recorder = null;
    }
    this.chunks = [];
    this.releaseMicrophone();
  }

  private releaseMicrophone(): void {
    if (this.stream) stopTracks(this.stream);
    this.stream = null;
  }

  private clearTimer(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

function micMessage(failure: unknown): string {
  const name = failure instanceof Error || failure instanceof DOMException ? failure.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return text.micDenied;
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return text.micMissing;
  return text.micUnavailable;
}

/** The server's French message (`audio_*`, `ai_*`, 429…), or the generic one. */
function failureMessage(failure: unknown): string | null {
  const apiError = asApiError(failure);
  if (apiError.status === 401) return null; // the session-expired modal takes over
  if (apiError.status >= 400 && apiError.status < 600 && apiError.message) return apiError.message;
  return fr.pages.consultations.ai.unavailable;
}
