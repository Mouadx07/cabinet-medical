import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideFileText, LucideLock, LucideRotateCw, LucideTriangleAlert } from '@lucide/angular';
import { Subscription } from 'rxjs';

import { Api } from '../../../core/api/api';
import { consultationsAiPatientSummary } from '../../../core/api/functions';
import { PatientSummaryResponse } from '../../../core/api/models/patient-summary-response';
import { SummarySource } from '../../../core/api/models/summary-source';
import { asApiError } from '../../../core/http/api-error';
import { silentErrors } from '../../../core/http/http-context';
import { fr } from '../../../i18n/fr';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../../ui/buttons/button-classes';
import { formatDate } from '../../../ui/format/format';
import { consultationUrl } from '../consultations.model';
import { AiActivity } from './ai-activity';
import { durationLabel } from './soap-draft.model';

const summary = fr.pages.consultations.summary;

type Phase = 'idle' | 'pending' | 'error' | 'done';

/**
 * « Synthèse du dossier » of the consultation workspace (IA-F3, M-16, T-52). Before the
 * consultation, the author of the draft asks the local assistant for a summary of the
 * patient's past finalized consultations, always through Django. At most 5 sentences, each
 * followed by links to its source consultations. It is a draft to check, labelled as such,
 * read only: nothing is saved (RG-19). While it runs, the elapsed time and « Annuler »
 * (IA-06); a failure shows the server's French message and « Réessayer » (IA-04).
 */
@Component({
  selector: 'mc-ai-summary-panel',
  imports: [LucideFileText, LucideLock, LucideRotateCw, LucideTriangleAlert, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'data-testid': 'summary-panel',
    role: 'region',
    'aria-labelledby': 'summary-heading',
    class: 'flex flex-col gap-3 rounded-panel border border-border bg-surface px-5 py-4',
  },
  template: `
    <div class="flex flex-wrap items-center gap-2">
      <svg lucideFileText [size]="20" class="text-primary" aria-hidden="true"></svg>
      <h2 id="summary-heading" class="text-15 font-bold">{{ text.heading }}</h2>
      @if (sentences().length > 0) {
        <span
          data-testid="summary-badge"
          class="rounded-pill bg-accent-tint px-2.5 py-1 text-12 font-semibold text-text"
          >{{ text.badge }}</span
        >
      }
    </div>

    @if (response(); as current) {
      @if (current.sentences.length === 0) {
        <p data-testid="summary-empty" class="text-sm text-text-muted">{{ text.empty }}</p>
      } @else {
        <ol data-testid="summary-sentences" class="flex flex-col gap-2.5">
          @for (sentence of current.sentences; track $index) {
            <li data-testid="summary-sentence" class="flex flex-col gap-1">
              <p class="text-sm leading-relaxed text-text">{{ sentence.text }}</p>
              <p class="flex flex-wrap items-center gap-1.5 text-12 text-text-muted">
                <span>{{ text.sources(sentence.sources.length) }}</span>
                @for (source of sentence.sources; track source.id) {
                  <a
                    data-testid="summary-source"
                    [routerLink]="urlOf(source)"
                    [attr.aria-label]="text.openSource(dateOf(source))"
                    class="rounded-pill bg-primary-tint px-2 py-0.5 font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >{{ text.source(dateOf(source)) }}</a
                  >
                }
              </p>
            </li>
          }
        </ol>
        <p data-testid="summary-check" class="text-12 text-text-muted">{{ text.check }}</p>
      }
      @if (current.model) {
        <p data-testid="summary-footer" class="flex items-start gap-1.5 text-12 text-text-muted">
          <svg lucideLock [size]="13" class="mt-0.5 shrink-0" aria-hidden="true"></svg>
          {{ text.local(current.consultations_count, duration()) }}
        </p>
      }
    } @else if (phase() !== 'pending') {
      <p class="text-sm text-text-muted">{{ text.body }}</p>
    }

    @if (phase() === 'pending') {
      <div data-testid="summary-pending" class="flex flex-col gap-2" role="status">
        <p class="flex items-center gap-2 text-sm font-medium text-text">
          <span [class]="spinnerClass + ' text-primary'" aria-hidden="true"></span
          >{{ text.pending }}
          <span
            data-testid="summary-elapsed"
            class="ms-auto text-13 text-text-muted tabular-nums"
            >{{ elapsedLabel(elapsed()) }}</span
          >
        </p>
        <button
          type="button"
          data-testid="summary-cancel"
          [class]="secondaryClass + ' self-start'"
          (click)="cancel()"
        >
          {{ text.cancel }}
        </button>
      </div>
    } @else if (phase() === 'error') {
      <div
        role="alert"
        data-testid="summary-error"
        class="flex flex-col gap-3 rounded-card bg-danger-tint px-3 py-3 text-sm text-text"
      >
        <p class="flex items-start gap-2">
          <svg
            lucideTriangleAlert
            [size]="16"
            class="mt-0.5 shrink-0 text-danger"
            aria-hidden="true"
          ></svg>
          {{ error() }}
        </p>
        <button
          type="button"
          data-testid="summary-retry"
          [class]="secondaryClass + ' self-start'"
          [disabled]="draftRunning()"
          (click)="generate()"
        >
          <svg lucideRotateCw [size]="14" aria-hidden="true"></svg>{{ text.retry }}
        </button>
      </div>
    } @else {
      @if (notice(); as message) {
        <p role="status" data-testid="summary-notice" class="text-13 text-text-muted">
          {{ message }}
        </p>
      }
      <div class="flex flex-col gap-1">
        <button
          type="button"
          data-testid="summary-generate"
          [class]="(response() ? secondaryClass : primaryClass) + ' self-start'"
          [disabled]="draftRunning()"
          [attr.aria-describedby]="draftRunning() ? 'summary-busy' : null"
          (click)="generate()"
        >
          <svg lucideFileText [size]="15" aria-hidden="true"></svg>
          {{ response() ? text.regenerate : text.generate }}
        </button>
        @if (draftRunning()) {
          <p id="summary-busy" data-testid="summary-busy" class="text-12 text-text-muted">
            {{ text.busy }}
          </p>
        }
      </div>
    }
  `,
})
export class PatientSummaryPanel implements OnDestroy {
  /** The author's draft consultation the summary is read before (§7.2 step 2). */
  readonly consultationId = input.required<string>();

  protected readonly text = summary;
  protected readonly elapsedLabel = fr.pages.consultations.ai.elapsed;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;

  private readonly api = inject(Api);
  private readonly http = inject(HttpClient);
  private readonly activity = inject(AiActivity);

  protected readonly phase = signal<Phase>('idle');
  protected readonly response = signal<PatientSummaryResponse | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly elapsed = signal(0);
  private readonly durationMs = signal(0);
  private request: Subscription | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  protected readonly sentences = computed(() => this.response()?.sentences ?? []);
  protected readonly duration = computed(() => durationLabel(this.durationMs()));
  /** The SOAP draft holds the local model: one generation at a time (D-61). */
  protected readonly draftRunning = computed(() => this.activity.running() === 'draft');

  ngOnDestroy(): void {
    this.stopRequest();
  }

  /** « Générer la synthèse » / « Réessayer » (IA-F3). */
  generate(): void {
    if (this.phase() === 'pending' || this.draftRunning()) return;
    this.stopRequest();
    this.activity.start('summary');
    this.phase.set('pending');
    this.error.set(null);
    this.notice.set(null);
    this.response.set(null);
    this.elapsed.set(0);
    const started = performance.now();
    this.timer = setInterval(() => this.elapsed.update((seconds) => seconds + 1), 1000);
    this.request = consultationsAiPatientSummary(
      this.http,
      this.api.rootUrl,
      { id: this.consultationId() },
      silentErrors(),
    ).subscribe({
      next: (answer) => {
        this.durationMs.set(performance.now() - started);
        this.response.set(answer.body);
        this.phase.set('done');
        this.stopRequest();
      },
      error: (error: unknown) => {
        this.stopRequest();
        const message = this.failureMessage(error);
        this.error.set(message);
        this.phase.set(message ? 'error' : 'idle');
      },
    });
  }

  /** « Annuler » (IA-06): the request is aborted; nothing was saved. */
  cancel(): void {
    this.stopRequest();
    this.phase.set('idle');
    this.notice.set(summary.cancelled);
  }

  protected urlOf(source: SummarySource): string {
    return consultationUrl(source.id);
  }

  protected dateOf(source: SummarySource): string {
    return formatDate(source.date);
  }

  /** French message of a failure, or null when the session-expired modal takes over. */
  private failureMessage(error: unknown): string | null {
    const apiError = asApiError(error);
    if (apiError.status === 401) return null;
    if (apiError.code.startsWith('ai_')) return apiError.message;
    if (apiError.status >= 400 && apiError.status < 500) return apiError.message;
    return summary.unavailable;
  }

  private stopRequest(): void {
    this.request?.unsubscribe();
    this.request = null;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.activity.stop('summary');
  }
}
