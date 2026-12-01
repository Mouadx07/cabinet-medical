import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Subscription } from 'rxjs';

import { asApiError } from '../../core/http/api-error';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../buttons/button-classes';
import { INPUT_CLASS } from '../forms/form-field';
import { SKELETON_DELAY_MS } from '../states/loading';
import {
  ChatterEntry,
  ChatterSource,
  ChatterTone,
  NOTE_MAX_LENGTH,
  authorName,
  changeLine,
  entryTone,
  entryWhen,
} from './chatter.model';

/**
 * Layout of a form with its chatter (cahier §9.3): the chatter is the right column on wide
 * screens and goes below the sheet on narrow ones.
 */
export const FORM_WITH_CHATTER_CLASS =
  'grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]';

/** Full class names, so Tailwind sees them in the source. */
const DOT_CLASS: Record<ChatterTone, string> = {
  primary: 'bg-primary',
  info: 'bg-info',
  warning: 'bg-warning',
};

const SKELETON_LINES = [0, 1, 2];

let nextId = 0;

/**
 * Chatter of a record (cahier §9.3, D-07, D-12, D-13): a timeline of tracked changes and
 * administrative internal notes, newest first, with the note field on top. No attachments:
 * medical attachments stay in the Dossier tab (D-07). Old → new values for administrative
 * fields only; a clinical field shows « champ modifié » (D-13, the API never sends its values).
 * States of §9.4: skeleton after 300 ms, empty, error with « Réessayer », older pages on
 * demand, pending submit, inline validation with focus.
 */
@Component({
  selector: 'mc-chatter',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <aside
      [attr.aria-label]="text.heading"
      [attr.aria-busy]="loading()"
      data-testid="chatter"
      class="flex flex-col gap-3.5 rounded-panel border border-border bg-surface p-[18px] text-text"
    >
      <h2 class="text-15 font-bold">{{ text.heading }}</h2>

      @if (canAddNote()) {
        <form novalidate data-testid="chatter-note-form" (submit)="submit($event)">
          <label [for]="noteId" class="sr-only">{{ text.noteLabel }}</label>
          <div class="flex gap-2">
            <input
              #noteInput
              type="text"
              autocomplete="off"
              data-testid="chatter-note-input"
              [id]="noteId"
              [class]="inputClass"
              [placeholder]="text.notePlaceholder"
              [value]="draft()"
              [attr.aria-invalid]="noteError() ? true : null"
              [attr.aria-describedby]="noteDescribedBy()"
              (input)="onInput($event)"
            />
            <button
              type="submit"
              data-testid="chatter-note-submit"
              class="shrink-0"
              [class]="primaryClass"
              [disabled]="pending()"
              [attr.aria-busy]="pending()"
            >
              @if (pending()) {
                <span [class]="spinnerClass" aria-hidden="true"></span>
                {{ text.addingNote }}
              } @else {
                {{ text.addNote }}
              }
            </button>
          </div>
          @if (noteError(); as error) {
            <p
              [id]="noteId + '-error'"
              data-testid="chatter-note-error"
              class="mt-1 text-xs font-medium text-danger"
            >
              {{ error }}
            </p>
          }
          <p [id]="noteId + '-hint'" class="mt-1 text-xs text-text-muted">{{ text.noteHint }}</p>
        </form>
      }

      @if (error()) {
        <div
          data-testid="chatter-error"
          role="alert"
          class="rounded-card bg-danger-tint px-4 py-3 text-13 text-danger"
        >
          <p class="font-semibold">{{ text.errorTitle }}</p>
          <p class="mt-0.5">{{ text.errorBody }}</p>
          <button type="button" class="mt-2" [class]="secondaryClass" (click)="reload()">
            {{ text.retry }}
          </button>
        </div>
      } @else if (showSkeleton()) {
        <ul
          data-testid="chatter-skeleton"
          class="flex flex-col gap-4 ps-1"
          [attr.aria-label]="text.loading"
        >
          @for (line of skeletonLines; track line) {
            <li class="flex gap-3">
              <span
                class="mt-1 size-2.5 shrink-0 animate-pulse rounded-full bg-surface-muted"
              ></span>
              <span class="flex flex-1 flex-col gap-1.5">
                <span class="block h-3.5 w-1/2 animate-pulse rounded-chip bg-surface-muted"></span>
                <span class="block h-3.5 w-5/6 animate-pulse rounded-chip bg-surface-muted"></span>
              </span>
            </li>
          }
        </ul>
      } @else if (loaded() && entries().length === 0) {
        <div
          data-testid="chatter-empty"
          class="rounded-card bg-surface-muted px-4 py-5 text-center"
        >
          <p class="text-13 font-semibold">{{ text.emptyTitle }}</p>
          @if (canAddNote()) {
            <p class="mt-1 text-12 text-text-muted">{{ text.emptyBody }}</p>
          }
        </div>
      } @else if (loaded()) {
        <ol
          data-testid="chatter-entries"
          class="m-0 flex list-none flex-col p-0 ps-1"
          [attr.aria-label]="text.entriesLabel"
        >
          @for (entry of entries(); track entry.id) {
            <li class="flex gap-3" data-testid="chatter-entry" [attr.data-kind]="entry.kind">
              <span class="flex flex-col items-center" aria-hidden="true">
                <span
                  data-testid="chatter-dot"
                  class="mt-[5px] size-2.5 shrink-0 rounded-full"
                  [class]="dotClass(entry)"
                  [attr.data-tone]="tone(entry)"
                ></span>
                <span class="my-1 w-0.5 flex-1 bg-border"></span>
              </span>
              <div class="min-w-0 flex-1 pb-3.5 text-13 leading-normal">
                <span class="sr-only"
                  >{{ entry.kind === 'note' ? text.kindNote : text.kindChange }} :
                </span>
                <span class="font-semibold" data-testid="chatter-author">{{ author(entry) }}</span>
                <span class="text-text-muted">
                  ·
                  <time [attr.datetime]="entry.created_at" data-testid="chatter-when">{{
                    when(entry)
                  }}</time></span
                >
                @if (entry.kind === 'note') {
                  <p
                    data-testid="chatter-note"
                    class="mt-1 rounded-control bg-surface-muted px-3 py-2 break-words whitespace-pre-line"
                  >
                    {{ entry.text }}
                  </p>
                } @else {
                  @for (change of entry.changes ?? []; track change.field) {
                    <p data-testid="chatter-change" class="break-words">{{ line(change) }}</p>
                  }
                }
              </div>
            </li>
          }
        </ol>
        @if (nextCursor()) {
          <div class="flex flex-col items-start gap-1">
            <button
              type="button"
              data-testid="chatter-more"
              [class]="secondaryClass"
              [disabled]="loadingMore()"
              [attr.aria-busy]="loadingMore()"
              (click)="loadMore()"
            >
              @if (loadingMore()) {
                <span [class]="spinnerClass" aria-hidden="true"></span>
                {{ text.loadingMore }}
              } @else {
                {{ text.loadMore }}
              }
            </button>
            @if (moreError()) {
              <p
                role="alert"
                data-testid="chatter-more-error"
                class="text-xs font-medium text-danger"
              >
                {{ text.loadMoreError }}
              </p>
            }
          </div>
        }
      }
    </aside>
  `,
})
export class Chatter {
  /** Feed and note API of the record, built by the screen from its generated client. */
  readonly source = input.required<ChatterSource>();
  /** False for roles that may read but not add notes (matrix action of the screen). */
  readonly canAddNote = input(true);

  private readonly notifications = inject(NotificationService);
  private readonly noteInput = viewChild<ElementRef<HTMLInputElement>>('noteInput');

  protected readonly text = fr.chatter;
  protected readonly inputClass = INPUT_CLASS + ' min-w-0 flex-1';
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly skeletonLines = SKELETON_LINES;
  protected readonly noteId = `mc-chatter-note-${nextId++}`;

  protected readonly entries = signal<readonly ChatterEntry[]>([]);
  protected readonly nextCursor = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly loaded = signal(false);
  protected readonly error = signal(false);
  protected readonly showSkeleton = signal(false);
  protected readonly loadingMore = signal(false);
  protected readonly moreError = signal(false);

  protected readonly draft = signal('');
  protected readonly pending = signal(false);
  private readonly submitted = signal(false);
  private readonly serverError = signal<string | null>(null);

  /** True while the note field holds unsent text: the screen's unsaved-changes guard asks it. */
  readonly hasDraft = computed(() => this.draft().trim().length > 0);

  protected readonly noteError = computed(() => {
    const server = this.serverError();
    if (server) return server;
    const value = this.draft().trim();
    if (value.length > NOTE_MAX_LENGTH) return this.text.noteTooLong(NOTE_MAX_LENGTH);
    if (this.submitted() && value.length === 0) return this.text.noteRequired;
    return null;
  });

  protected readonly noteDescribedBy = computed(() =>
    this.noteError() ? `${this.noteId}-error ${this.noteId}-hint` : `${this.noteId}-hint`,
  );

  private loadSub: Subscription | null = null;
  private moreSub: Subscription | null = null;
  private noteSub: Subscription | null = null;

  constructor() {
    effect(() => {
      const source = this.source();
      untracked(() => this.loadFirstPage(source));
    });
    // Skeletons only when a load lasts > 300 ms (cahier §9.4).
    effect((onCleanup) => {
      if (!this.loading()) {
        this.showSkeleton.set(false);
        return;
      }
      const timer = setTimeout(() => this.showSkeleton.set(true), SKELETON_DELAY_MS);
      onCleanup(() => clearTimeout(timer));
    });
    inject(DestroyRef).onDestroy(() => {
      this.loadSub?.unsubscribe();
      this.moreSub?.unsubscribe();
      this.noteSub?.unsubscribe();
    });
  }

  reload(): void {
    this.loadFirstPage(this.source());
  }

  protected loadMore(): void {
    const cursor = this.nextCursor();
    if (cursor === null || this.loadingMore()) return;
    this.loadingMore.set(true);
    this.moreError.set(false);
    this.moreSub = this.source()
      .load(cursor)
      .subscribe({
        next: (page) => {
          const known = new Set(this.entries().map((entry) => entry.id));
          const older = page.results.filter((entry) => !known.has(entry.id));
          this.entries.update((entries) => [...entries, ...older]);
          this.nextCursor.set(page.next_cursor);
          this.loadingMore.set(false);
        },
        error: () => {
          this.moreError.set(true);
          this.loadingMore.set(false);
        },
      });
  }

  protected onInput(event: Event): void {
    this.draft.set((event.target as HTMLInputElement).value);
    this.serverError.set(null);
  }

  protected submit(event: Event): void {
    event.preventDefault();
    if (this.pending()) return;
    this.submitted.set(true);
    this.serverError.set(null);
    if (this.noteError()) {
      this.focusNote();
      return;
    }
    this.pending.set(true);
    this.noteSub = this.source()
      .addNote(this.draft().trim())
      .subscribe({
        next: (entry) => {
          this.entries.update((entries) => [entry, ...entries]);
          this.draft.set('');
          this.submitted.set(false);
          this.pending.set(false);
          this.notifications.success(this.text.noteAdded);
        },
        error: (error: unknown) => {
          this.pending.set(false);
          const apiError = asApiError(error);
          const fieldMessages = apiError.fields['text'] ?? [];
          if (fieldMessages.length > 0) {
            this.serverError.set(fieldMessages.join(' '));
            this.focusNote();
          } else {
            this.notifications.error(apiError.message);
          }
        },
      });
  }

  protected author(entry: ChatterEntry): string {
    return authorName(entry);
  }

  protected when(entry: ChatterEntry): string {
    return entryWhen(entry.created_at);
  }

  protected line = changeLine;

  protected tone(entry: ChatterEntry): ChatterTone {
    return entryTone(entry);
  }

  protected dotClass(entry: ChatterEntry): string {
    return `mt-[5px] size-2.5 shrink-0 rounded-full ${DOT_CLASS[entryTone(entry)]}`;
  }

  private loadFirstPage(source: ChatterSource): void {
    this.loadSub?.unsubscribe();
    this.moreSub?.unsubscribe();
    this.loading.set(true);
    this.error.set(false);
    this.moreError.set(false);
    this.loadingMore.set(false);
    this.loadSub = source.load(null).subscribe({
      next: (page) => {
        this.entries.set(page.results);
        this.nextCursor.set(page.next_cursor);
        this.loaded.set(true);
        this.loading.set(false);
      },
      error: () => {
        this.error.set(true);
        this.loading.set(false);
      },
    });
  }

  private focusNote(): void {
    this.noteInput()?.nativeElement.focus();
  }
}
