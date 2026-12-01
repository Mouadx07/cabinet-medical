import { ChangeDetectionStrategy, Component, computed, signal, viewChild } from '@angular/core';
import { NEVER, Observable, map, switchMap, throwError, timer } from 'rxjs';

import { ApiError } from '../core/http/api-error';
import { fr } from '../i18n/fr';
import { Chatter } from '../ui/chatter/chatter';
import { ChatterEntry, ChatterPage, ChatterSource } from '../ui/chatter/chatter.model';

type DemoChatterState = 'data' | 'loading' | 'empty' | 'error' | 'readonly';

const DEMO_DELAY_MS = 600;
const SALMA = { id: 'demo-salma', name: 'Salma Idrissi' };
const BENALI = { id: 'demo-benali', name: 'Dr Karim Benali' };
const MINUTE_MS = 60_000;

function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * MINUTE_MS).toISOString();
}

/** Fictitious feed of the approved patient mockup (FichePatient), newest first. */
function firstPage(): ChatterPage {
  return {
    next_cursor: 'demo-page-2',
    results: [
      {
        kind: 'change',
        id: 'demo-c1',
        created_at: minutesAgo(12),
        author: SALMA,
        action: 'patient.update',
        changes: [
          { field: 'phone', label: 'Téléphone', old: '06 12 34 50 00', new: '06 12 34 56 78' },
        ],
      },
      {
        kind: 'note',
        id: 'demo-n1',
        created_at: minutesAgo(70),
        author: SALMA,
        text: 'Préfère être appelée le matin. Carte CNSS à rapporter à la prochaine visite.',
      },
      {
        kind: 'change',
        id: 'demo-c2',
        created_at: minutesAgo(110),
        author: BENALI,
        action: 'patient.update',
        changes: [{ field: 'allergies', label: 'Allergies', clinical: true }],
      },
    ],
  };
}

const OLDER_PAGE: ChatterPage = {
  next_cursor: null,
  results: [
    {
      kind: 'change',
      id: 'demo-c3',
      created_at: '2026-05-20T08:47:00Z',
      author: SALMA,
      action: 'patient.update',
      changes: [
        { field: 'coverage', label: 'Organisme', old: 'CNOPS', new: 'CNSS' },
        { field: 'email', label: 'Adresse e-mail', old: null, new: 'y.amrani@example.ma' },
      ],
    },
    {
      kind: 'change',
      id: 'demo-c4',
      created_at: '2026-01-12T08:47:00Z',
      author: SALMA,
      action: 'patient.create',
      changes: [{ field: 'birth_date', label: 'Date de naissance', old: null, new: '1984-03-07' }],
    },
  ],
};

let demoNoteId = 0;

/**
 * Chatter demo of the style guide (T-19): the right column of the patient form, with a
 * switch for each §9.4 state and a read-only variant. Fake source: a note containing
 * « erreur » is refused with a 400 on its text.
 */
@Component({
  selector: 'mc-chatter-demo',
  imports: [Chatter],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3' },
  template: `
    <div
      role="group"
      [attr.aria-label]="text.chatterStates"
      class="inline-flex flex-wrap self-start rounded-control border border-border bg-surface p-[3px]"
    >
      @for (option of states; track option) {
        <button
          type="button"
          [attr.aria-pressed]="state() === option"
          [attr.data-chatter-state]="option"
          class="h-8 rounded-[7px] px-3 text-13 font-medium"
          [class]="state() === option ? 'bg-primary text-on-primary' : 'text-text hover:bg-bg'"
          (click)="state.set(option)"
        >
          {{ text.chatterStateLabels[option] }}
        </button>
      }
    </div>
    <mc-chatter
      data-testid="chatter-demo"
      [source]="source()"
      [canAddNote]="state() !== 'readonly'"
    />
  `,
})
export class ChatterDemo {
  protected readonly text = fr.pages.designSystem;
  protected readonly states: readonly DemoChatterState[] = [
    'data',
    'loading',
    'empty',
    'error',
    'readonly',
  ];
  protected readonly state = signal<DemoChatterState>('data');
  private readonly chatter = viewChild(Chatter);

  /** The note field holds unsent text (the form's unsaved-changes guard). */
  readonly hasDraft = computed(() => this.chatter()?.hasDraft() ?? false);

  /** A new source per state, so the chatter loads again when the state changes. */
  protected readonly source = computed<ChatterSource>(() => {
    const state = this.state();
    return {
      load: (cursor) => this.load(state, cursor),
      addNote: (text) => this.addNote(text),
    };
  });

  private load(state: DemoChatterState, cursor: string | null): Observable<ChatterPage> {
    switch (state) {
      case 'loading':
        return NEVER;
      case 'empty':
        return timer(DEMO_DELAY_MS).pipe(map(() => ({ results: [], next_cursor: null })));
      case 'error':
        return timer(DEMO_DELAY_MS).pipe(
          switchMap(() =>
            throwError(() => new ApiError(0, 'network_error', fr.errors.network_error)),
          ),
        );
      default:
        return timer(DEMO_DELAY_MS).pipe(map(() => (cursor === null ? firstPage() : OLDER_PAGE)));
    }
  }

  private addNote(text: string): Observable<ChatterEntry> {
    if (text.toLowerCase().includes('erreur')) {
      return timer(DEMO_DELAY_MS).pipe(
        switchMap(() =>
          throwError(
            () =>
              new ApiError(400, 'validation_error', fr.errors.validation_error, {
                text: [this.text.chatterRejected],
              }),
          ),
        ),
      );
    }
    return timer(DEMO_DELAY_MS).pipe(
      map(() => ({
        kind: 'note' as const,
        id: `demo-note-${++demoNoteId}`,
        created_at: new Date().toISOString(),
        author: SALMA,
        text,
      })),
    );
  }
}
