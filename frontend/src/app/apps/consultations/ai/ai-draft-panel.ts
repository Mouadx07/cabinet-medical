import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnDestroy,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { LucideLock, LucideRotateCw, LucideSparkles, LucideTriangleAlert } from '@lucide/angular';
import { Subscription } from 'rxjs';

import { Api } from '../../../core/api/api';
import { consultationsAiSoapDraft } from '../../../core/api/functions';
import { SoapDraftResponse } from '../../../core/api/models/soap-draft-response';
import { asApiError } from '../../../core/http/api-error';
import { silentErrors } from '../../../core/http/http-context';
import { NotificationService } from '../../../core/notifications/notification.service';
import { fr } from '../../../i18n/fr';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../../../ui/buttons/button-classes';
import { TextField } from '../consultations.model';
import { AiActivity } from './ai-activity';
import {
  SECTION_TARGET,
  SOAP_SECTIONS,
  SectionDecision,
  SoapSection,
  availableSections,
  constantesLine,
  durationLabel,
  sectionText,
} from './soap-draft.model';

const text = fr.pages.consultations;
const ai = text.ai;

/** Label of each consultation field a section can fill (D-51). */
const FIELD_LABELS: Readonly<Record<TextField, string>> = {
  visit_reason: text.notes.visitReason,
  anamnesis: text.notes.anamnesis,
  examination: text.notes.examination,
  diagnosis: text.notes.diagnosis,
  icd10_code: text.notes.icd10,
  plan: text.notes.plan,
};

/** An accepted section, for the workspace to put into the consultation (RG-19). */
export interface AcceptedSection {
  readonly section: SoapSection;
  readonly field: TextField;
  readonly text: string;
}

type Phase = 'idle' | 'pending' | 'error' | 'draft';

const SMALL_BUTTON =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-control px-3 text-13 font-medium ' +
  'transition-colors duration-fast disabled:cursor-not-allowed disabled:opacity-50';
const ACCEPT_CLASS = `${SMALL_BUTTON} bg-primary font-semibold text-on-primary hover:bg-primary-hover`;
const OUTLINE_CLASS = `${SMALL_BUTTON} border border-border-strong bg-surface text-text hover:bg-surface-muted`;
const REJECT_CLASS = `${SMALL_BUTTON} border border-border-strong bg-surface text-danger hover:bg-danger-tint`;

function pendingDecisions(): Record<SoapSection, SectionDecision> {
  return { subjectif: 'pending', objectif: 'pending', analyse: 'pending', plan: 'pending' };
}

/**
 * AI assistant panel of the consultation workspace (IA-F1, cahier §7.2 steps 6–7, D-42).
 * « Générer le brouillon » sends the notes through Django (never to the AI service
 * directly); while it runs, a progress bar, the elapsed time and « Annuler » (IA-06). The
 * draft is shown section by section (S, O, A, P, missing information, warnings), clearly
 * labelled « Brouillon IA »; each section is accepted (as is or modified) or rejected.
 * Only an accepted section leaves the panel (`accepted`), and only through a click of the
 * doctor (RG-19, IA-03). A failure shows the server's French message; the notes are never
 * touched (IA-04).
 */
@Component({
  selector: 'mc-ai-draft-panel',
  imports: [LucideLock, LucideRotateCw, LucideSparkles, LucideTriangleAlert],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'data-testid': 'ai-panel',
    role: 'complementary',
    '[attr.aria-label]': 'heading',
    class: 'flex flex-col gap-3 rounded-panel border border-border bg-surface px-5 py-4',
  },
  template: `
    <div class="flex flex-wrap items-center gap-2">
      <svg lucideSparkles [size]="20" class="text-primary" aria-hidden="true"></svg>
      <h2 class="text-15 font-bold">{{ response() ? ai.draftHeading : ai.heading }}</h2>
      @if (response()) {
        <span
          data-testid="ai-draft-badge"
          class="rounded-pill bg-accent-tint px-2.5 py-1 text-12 font-semibold text-text"
          >{{ ai.draftBadge }}</span
        >
        @if (decided() < total()) {
          <span
            class="rounded-pill bg-warning-tint px-2.5 py-1 text-12 font-semibold text-warning"
            >{{ ai.toValidate }}</span
          >
        }
      }
    </div>

    @if (response(); as current) {
      @if (total() > 0) {
        <div class="flex items-center gap-3">
          <span data-testid="ai-progress" class="shrink-0 text-13 text-text-muted tabular-nums">{{
            ai.progress(acceptedCount(), total())
          }}</span>
          <div
            role="progressbar"
            class="h-1.5 flex-1 overflow-hidden rounded-pill bg-surface-muted"
            [attr.aria-label]="ai.progressLabel"
            aria-valuemin="0"
            [attr.aria-valuemax]="total()"
            [attr.aria-valuenow]="acceptedCount()"
            [attr.aria-valuetext]="ai.progress(acceptedCount(), total())"
          >
            <div
              class="h-full rounded-pill bg-primary transition-[width] duration-fast"
              [style.width.%]="(acceptedCount() / total()) * 100"
            ></div>
          </div>
        </div>
      }

      @for (section of sections; track section) {
        <section
          [attr.data-testid]="'ai-section-' + section"
          [attr.data-state]="decisionOf(section)"
          [attr.aria-labelledby]="'ai-heading-' + section"
          [class]="cardClass(section)"
        >
          <div class="flex flex-wrap items-center gap-2">
            <span
              aria-hidden="true"
              class="flex size-6 items-center justify-center rounded-control bg-primary-tint text-12 font-bold text-primary"
              >{{ ai.letters[section] }}</span
            >
            <h3 [id]="'ai-heading-' + section" class="text-sm font-bold">
              {{ ai.sections[section] }}
            </h3>
            <span
              [attr.data-testid]="'ai-state-' + section"
              [class]="'ms-auto text-12 font-medium ' + stateTone(section)"
              >{{ stateLabel(section) }}</span
            >
          </div>

          @if (editing() === section) {
            <textarea
              rows="4"
              [id]="'ai-edit-' + section"
              [attr.data-testid]="'ai-edit-' + section"
              [attr.aria-label]="ai.editLabel(ai.sections[section])"
              class="block w-full resize-y rounded-control border border-border-strong bg-surface px-3 py-2 text-sm text-text"
              [value]="editText()"
              (input)="editText.set($any($event.target).value)"
            ></textarea>
          } @else if (textOf(section); as body) {
            <p
              [attr.data-testid]="'ai-text-' + section"
              class="whitespace-pre-line text-sm leading-relaxed text-text"
            >
              {{ body }}
            </p>
          } @else {
            <p [attr.data-testid]="'ai-text-' + section" class="text-sm italic text-text-muted">
              {{ ai.nothing }}
            </p>
          }

          @if (section === 'objectif' && vitalsLine(); as line) {
            <p data-testid="ai-constantes" class="text-12 text-text-muted">
              <span class="font-semibold">{{ ai.constantes }} :</span> {{ line }}
            </p>
          }

          @if (editable()) {
            <div class="flex flex-wrap gap-2">
              @switch (decisionOf(section)) {
                @case ('pending') {
                  @if (editing() === section) {
                    <button
                      type="button"
                      [attr.data-testid]="'ai-accept-' + section"
                      [class]="acceptClass"
                      [disabled]="editText().trim() === ''"
                      (click)="accept(section)"
                    >
                      {{ ai.acceptEdited }}
                    </button>
                    <button
                      type="button"
                      [attr.data-testid]="'ai-cancel-edit-' + section"
                      [class]="outlineClass"
                      (click)="editing.set(null)"
                    >
                      {{ ai.cancelEdit }}
                    </button>
                  } @else {
                    <button
                      type="button"
                      [attr.data-testid]="'ai-accept-' + section"
                      [attr.aria-label]="ai.accept + ' : ' + ai.sections[section]"
                      [class]="acceptClass"
                      [disabled]="!textOf(section)"
                      (click)="accept(section)"
                    >
                      {{ ai.accept }}
                    </button>
                    <button
                      type="button"
                      [attr.data-testid]="'ai-modify-' + section"
                      [attr.aria-label]="ai.edit + ' : ' + ai.sections[section]"
                      [class]="outlineClass"
                      [disabled]="!textOf(section)"
                      (click)="edit(section)"
                    >
                      {{ ai.edit }}
                    </button>
                    <button
                      type="button"
                      [attr.data-testid]="'ai-reject-' + section"
                      [attr.aria-label]="ai.reject + ' : ' + ai.sections[section]"
                      [class]="rejectClass"
                      (click)="decide(section, 'rejected')"
                    >
                      {{ ai.reject }}
                    </button>
                  }
                }
                @case ('rejected') {
                  <button
                    type="button"
                    [attr.data-testid]="'ai-undo-' + section"
                    [attr.aria-label]="ai.undoReject + ' : ' + ai.sections[section]"
                    [class]="outlineClass"
                    (click)="decide(section, 'pending')"
                  >
                    {{ ai.undoReject }}
                  </button>
                }
              }
            </div>
          }
        </section>
      }

      @if (current.draft.informations_manquantes.length > 0) {
        <div data-testid="ai-missing" class="rounded-card bg-surface-muted px-3 py-3 text-13">
          <h3 class="font-bold">{{ ai.missing }}</h3>
          <ul class="mt-1 list-disc ps-4">
            @for (item of current.draft.informations_manquantes; track $index) {
              <li>{{ item }}</li>
            }
          </ul>
        </div>
      }
      @if (current.draft.avertissements.length > 0) {
        <div
          data-testid="ai-warnings"
          class="rounded-card bg-warning-tint px-3 py-3 text-13 text-text"
        >
          <h3 class="flex items-center gap-1.5 font-bold text-warning">
            <svg lucideTriangleAlert [size]="14" aria-hidden="true"></svg>{{ ai.warnings }}
          </h3>
          <ul class="mt-1 list-disc ps-4">
            @for (item of current.draft.avertissements; track $index) {
              <li>{{ item }}</li>
            }
          </ul>
        </div>
      }
      <p data-testid="ai-footer" class="flex items-start gap-1.5 text-12 text-text-muted">
        <svg lucideLock [size]="13" class="mt-0.5 shrink-0" aria-hidden="true"></svg>
        {{ ai.local(duration()) }}
      </p>
    } @else {
      <p class="text-sm text-text-muted">{{ ai.body }}</p>
    }

    @if (phase() === 'pending') {
      <div data-testid="ai-pending" class="flex flex-col gap-2" role="status">
        <p class="flex items-center gap-2 text-sm font-medium text-text">
          <span [class]="spinnerClass + ' text-primary'" aria-hidden="true"></span>{{ ai.pending }}
          <span data-testid="ai-elapsed" class="ms-auto text-13 text-text-muted tabular-nums">{{
            ai.elapsed(elapsed())
          }}</span>
        </p>
        <div
          role="progressbar"
          [attr.aria-label]="ai.pending"
          [attr.aria-valuetext]="ai.elapsed(elapsed())"
          class="h-1.5 overflow-hidden rounded-pill bg-surface-muted"
        >
          <div class="h-full w-full animate-pulse rounded-pill bg-primary"></div>
        </div>
        <button
          type="button"
          data-testid="ai-cancel"
          [class]="secondaryClass + ' self-start'"
          (click)="cancel()"
        >
          {{ ai.cancel }}
        </button>
      </div>
    } @else if (phase() === 'error') {
      <div
        role="alert"
        data-testid="ai-error"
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
        @if (editable()) {
          <button
            type="button"
            data-testid="ai-retry"
            [class]="secondaryClass + ' self-start'"
            [disabled]="summaryRunning()"
            (click)="generate()"
          >
            <svg lucideRotateCw [size]="14" aria-hidden="true"></svg>{{ ai.retry }}
          </button>
        }
      </div>
    } @else if (editable()) {
      @if (notice(); as message) {
        <p role="status" data-testid="ai-notice" class="text-13 text-text-muted">
          {{ message }}
        </p>
      }
      <div class="flex flex-col gap-1">
        <button
          type="button"
          data-testid="ai-generate"
          [class]="(response() ? secondaryClass : primaryClass) + ' self-start'"
          [disabled]="!hasNotes() || summaryRunning()"
          [attr.aria-describedby]="generateHint()"
          (click)="generate()"
        >
          <svg lucideSparkles [size]="15" aria-hidden="true"></svg>
          {{ response() ? ai.regenerate : ai.generate }}
        </button>
        @if (!hasNotes()) {
          <p id="ai-notes-needed" class="text-12 text-text-muted">{{ ai.notesNeeded }}</p>
        } @else if (summaryRunning()) {
          <p id="ai-busy" data-testid="ai-busy" class="text-12 text-text-muted">{{ ai.busy }}</p>
        }
      </div>
    } @else if (!response()) {
      <p data-testid="ai-read-only" class="text-13 text-text-muted">{{ ai.readOnly }}</p>
    }

    @if (!response()) {
      <p class="flex items-center gap-1.5 text-12 text-text-muted">
        <svg lucideLock [size]="13" aria-hidden="true"></svg>{{ ai.localIdle }}
      </p>
    }
  `,
})
export class AiDraftPanel implements OnDestroy {
  /** The consultation the draft is for (its author's draft, §7.2 step 2). */
  readonly consultationId = input.required<string>();
  /** The notes as displayed (D-51), sent as they are; nothing is saved by the call. */
  readonly notes = input.required<string>();
  /** The author's draft: generating and deciding are allowed. */
  readonly editable = input(false);
  readonly accepted = output<AcceptedSection>();

  protected readonly ai = ai;
  protected readonly heading = ai.heading;
  protected readonly sections = SOAP_SECTIONS;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly acceptClass = ACCEPT_CLASS;
  protected readonly outlineClass = OUTLINE_CLASS;
  protected readonly rejectClass = REJECT_CLASS;

  private readonly api = inject(Api);
  private readonly http = inject(HttpClient);
  private readonly notifications = inject(NotificationService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly activity = inject(AiActivity);

  protected readonly phase = signal<Phase>('idle');
  protected readonly response = signal<SoapDraftResponse | null>(null);
  protected readonly decisions = signal(pendingDecisions());
  protected readonly editing = signal<SoapSection | null>(null);
  protected readonly editText = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly elapsed = signal(0);
  private readonly durationMs = signal(0);
  private request: Subscription | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  protected readonly hasNotes = computed(() => this.notes().trim() !== '');
  /** The record summary holds the local model: one generation at a time (D-61). */
  protected readonly summaryRunning = computed(() => this.activity.running() === 'summary');
  protected readonly generateHint = computed(() => {
    if (!this.hasNotes()) return 'ai-notes-needed';
    return this.summaryRunning() ? 'ai-busy' : null;
  });
  private readonly available = computed(() => {
    const current = this.response();
    return current ? availableSections(current.draft) : [];
  });
  protected readonly total = computed(() => this.available().length);
  protected readonly acceptedCount = computed(
    () => this.available().filter((section) => this.decisions()[section] === 'accepted').length,
  );
  protected readonly decided = computed(
    () => this.available().filter((section) => this.decisions()[section] !== 'pending').length,
  );
  protected readonly duration = computed(() => durationLabel(this.durationMs()));
  protected readonly vitalsLine = computed(() => {
    const current = this.response();
    return current ? constantesLine(current.draft.objectif.constantes) : null;
  });

  ngOnDestroy(): void {
    this.stopRequest();
  }

  /** « Générer le brouillon » / « Réessayer » (§7.2 step 1). */
  generate(): void {
    if (!this.editable() || !this.hasNotes() || this.phase() === 'pending') return;
    if (this.summaryRunning()) return;
    this.stopRequest();
    this.activity.start('draft');
    this.phase.set('pending');
    this.error.set(null);
    this.notice.set(null);
    this.response.set(null);
    this.editing.set(null);
    this.decisions.set(pendingDecisions());
    this.elapsed.set(0);
    const started = performance.now();
    this.timer = setInterval(() => this.elapsed.update((seconds) => seconds + 1), 1000);
    this.request = consultationsAiSoapDraft(
      this.http,
      this.api.rootUrl,
      { id: this.consultationId(), body: { notes: this.notes() } },
      silentErrors(),
    ).subscribe({
      next: (answer) => {
        this.durationMs.set(performance.now() - started);
        this.response.set(answer.body);
        this.phase.set('draft');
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

  /** « Annuler » (IA-06): the request is aborted; nothing was saved, the notes stay. */
  cancel(): void {
    this.stopRequest();
    this.phase.set('idle');
    this.notice.set(ai.cancelled);
  }

  protected decisionOf(section: SoapSection): SectionDecision {
    return this.decisions()[section];
  }

  protected textOf(section: SoapSection): string | null {
    const current = this.response();
    return current ? sectionText(current.draft, section) : null;
  }

  protected edit(section: SoapSection): void {
    this.editing.set(section);
    this.editText.set(this.textOf(section) ?? '');
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLElement>(`#ai-edit-${section}`)?.focus(),
      { injector: this.injector },
    );
  }

  protected decide(section: SoapSection, decision: SectionDecision): void {
    this.decisions.update((current) => ({ ...current, [section]: decision }));
  }

  /** « Accepter »: only this click puts a section into the consultation (RG-19). */
  protected accept(section: SoapSection): void {
    if (!this.editable()) return;
    const value = this.editing() === section ? this.editText().trim() : this.textOf(section);
    if (!value) return;
    const field = SECTION_TARGET[section];
    this.editing.set(null);
    this.decide(section, 'accepted');
    this.accepted.emit({ section, field, text: value });
    this.notifications.success(ai.acceptedToast(FIELD_LABELS[field]));
  }

  protected stateLabel(section: SoapSection): string {
    if (!this.textOf(section)) return '';
    switch (this.decisionOf(section)) {
      case 'accepted':
        return ai.stateAccepted;
      case 'rejected':
        return ai.stateRejected;
      default:
        return ai.statePending;
    }
  }

  protected stateTone(section: SoapSection): string {
    switch (this.decisionOf(section)) {
      case 'accepted':
        return 'text-success';
      case 'rejected':
        return 'text-text-muted';
      default:
        return 'text-warning';
    }
  }

  /** D-42: cards tinted by their state. */
  protected cardClass(section: SoapSection): string {
    const base = 'flex flex-col gap-2 rounded-card border px-4 py-3';
    if (!this.textOf(section)) return `${base} border-border bg-surface-muted`;
    switch (this.decisionOf(section)) {
      case 'accepted':
        return `${base} border-success bg-success-tint`;
      case 'rejected':
        return `${base} border-border bg-surface-muted [&_p]:text-text-muted`;
      default:
        return `${base} border-border bg-surface`;
    }
  }

  /** French message of a failure, or null when the session-expired modal takes over. */
  private failureMessage(error: unknown): string | null {
    const apiError = asApiError(error);
    if (apiError.status === 401) return null;
    if (apiError.code.startsWith('ai_')) return apiError.message;
    if (apiError.status >= 400 && apiError.status < 500) return apiError.message;
    return ai.unavailable;
  }

  private stopRequest(): void {
    this.request?.unsubscribe();
    this.request = null;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.activity.stop('draft');
  }
}
