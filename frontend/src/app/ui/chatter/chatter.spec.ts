import { ChangeDetectionStrategy, Component, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';

import { settle } from '../../core/auth/testing/auth-fakes';
import { ApiError } from '../../core/http/api-error';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { buttonByText, query } from '../../testing/dom';
import { SKELETON_DELAY_MS } from '../states/loading';
import { Chatter } from './chatter';
import { ChatterEntry, ChatterPage, ChatterSource, NOTE_MAX_LENGTH } from './chatter.model';

const text = fr.chatter;

const SALMA = { id: 'u-1', name: 'Salma Idrissi' };
const BENALI = { id: 'u-2', name: 'Dr Karim Benali' };

const PHONE_CHANGE: ChatterEntry = {
  kind: 'change',
  id: 'c-1',
  created_at: '2026-06-12T09:42:00Z',
  author: SALMA,
  action: 'patient.update',
  changes: [{ field: 'phone', label: 'Téléphone', old: '06 12 34 50 00', new: '06 12 34 56 78' }],
};
const ALLERGY_CHANGE: ChatterEntry = {
  kind: 'change',
  id: 'c-2',
  created_at: '2026-06-12T08:02:00Z',
  author: BENALI,
  action: 'patient.update',
  changes: [{ field: 'allergies', label: 'Allergies', clinical: true }],
};
const OLD_NOTE: ChatterEntry = {
  kind: 'note',
  id: 'n-1',
  created_at: '2026-01-12T08:47:00Z',
  author: SALMA,
  text: 'Préfère être appelée le matin.',
};

/** Fake source: each call returns a subject the test answers. */
class FakeSource implements ChatterSource {
  readonly loads: { cursor: string | null; response: Subject<ChatterPage> }[] = [];
  readonly notes: { text: string; response: Subject<ChatterEntry> }[] = [];

  load(cursor: string | null): Subject<ChatterPage> {
    const response = new Subject<ChatterPage>();
    this.loads.push({ cursor, response });
    return response;
  }

  addNote(text: string): Subject<ChatterEntry> {
    const response = new Subject<ChatterEntry>();
    this.notes.push({ text, response });
    return response;
  }

  answerLoad(page: ChatterPage, index = this.loads.length - 1): void {
    this.loads[index].response.next(page);
    this.loads[index].response.complete();
  }
}

@Component({
  imports: [Chatter],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<mc-chatter [source]="source" [canAddNote]="canAddNote()" />`,
})
class HostPage {
  readonly source = new FakeSource();
  readonly canAddNote = signal(true);
  readonly chatter = viewChild.required(Chatter);
}

describe('Chatter (cahier §9.3, §9.4, D-07, D-12, D-13)', () => {
  let fixture: ComponentFixture<HostPage>;
  let host: HostPage;
  let notifications: { success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };

  function create(): void {
    fixture = TestBed.createComponent(HostPage);
    host = fixture.componentInstance;
    fixture.detectChanges();
  }

  beforeEach(() => {
    notifications = { success: vi.fn(), error: vi.fn() };
    TestBed.configureTestingModule({
      providers: [{ provide: NotificationService, useValue: notifications }],
    });
  });

  afterEach(() => vi.useRealTimers());

  async function stable(): Promise<void> {
    await settle();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function el(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function entries(): HTMLElement[] {
    return [...el().querySelectorAll<HTMLElement>('[data-testid="chatter-entry"]')];
  }

  function input(): HTMLInputElement {
    return query<HTMLInputElement>(el(), '[data-testid="chatter-note-input"]');
  }

  function submitButton(): HTMLButtonElement {
    return query<HTMLButtonElement>(el(), '[data-testid="chatter-note-submit"]');
  }

  async function type(value: string): Promise<void> {
    input().value = value;
    input().dispatchEvent(new Event('input'));
    await stable();
  }

  async function submit(): Promise<void> {
    submitButton().click();
    await stable();
  }

  async function loaded(page: ChatterPage): Promise<void> {
    create();
    host.source.answerLoad(page);
    await stable();
  }

  it('§9.3 renders change entries: who, what, when (old → new for administrative fields)', async () => {
    await loaded({ results: [PHONE_CHANGE, ALLERGY_CHANGE, OLD_NOTE], next_cursor: null });

    expect(host.source.loads).toEqual([expect.objectContaining({ cursor: null })]);
    const [phone, allergy, note] = entries();
    expect(phone.dataset['kind']).toBe('change');
    expect(query(phone, '[data-testid="chatter-author"]').textContent?.trim()).toBe(
      'Salma Idrissi',
    );
    expect(query(phone, '[data-testid="chatter-when"]').getAttribute('datetime')).toBe(
      PHONE_CHANGE.created_at,
    );
    expect(query(phone, '[data-testid="chatter-change"]').textContent?.trim()).toBe(
      'Téléphone : 06 12 34 50 00 → 06 12 34 56 78',
    );
    expect(query(phone, '[data-testid="chatter-dot"]').dataset['tone']).toBe('primary');
    expect(query(allergy, '[data-testid="chatter-change"]').textContent?.trim()).toBe(
      'Allergies : champ modifié',
    );
    expect(query(allergy, '[data-testid="chatter-dot"]').dataset['tone']).toBe('info');
    expect(note.dataset['kind']).toBe('note');
    expect(query(note, '[data-testid="chatter-note"]').textContent?.trim()).toBe(OLD_NOTE.text);
    expect(query(note, '[data-testid="chatter-when"]').textContent?.trim()).toBe(
      '12/01/2026 09:47',
    );
  });

  it('D-12 adding a note appends it at the top, clears the field and toasts', async () => {
    await loaded({ results: [PHONE_CHANGE], next_cursor: null });

    await type('  Rappeler pour la carte CNSS  ');
    expect(host.chatter().hasDraft()).toBe(true);
    await submit();

    expect(host.source.notes.map((call) => call.text)).toEqual(['Rappeler pour la carte CNSS']);
    const created: ChatterEntry = {
      kind: 'note',
      id: 'n-9',
      created_at: '2026-06-12T10:00:00Z',
      author: SALMA,
      text: 'Rappeler pour la carte CNSS',
    };
    host.source.notes[0].response.next(created);
    await stable();

    expect(entries().map((entry) => entry.dataset['kind'])).toEqual(['note', 'change']);
    expect(query(entries()[0], '[data-testid="chatter-note"]').textContent?.trim()).toBe(
      'Rappeler pour la carte CNSS',
    );
    expect(input().value).toBe('');
    expect(host.chatter().hasDraft()).toBe(false);
    expect(notifications.success).toHaveBeenCalledWith(text.noteAdded);
  });

  it('D-12 shows the administrative-only hint under the note field', async () => {
    await loaded({ results: [], next_cursor: null });
    const describedBy = input().getAttribute('aria-describedby') ?? '';
    const hint = query(el(), `#${describedBy.split(' ').pop()}`);
    expect(hint.textContent?.trim()).toBe(text.noteHint);
    expect(text.noteHint.toLowerCase()).toContain('notes administratives uniquement');
    expect(query(el(), `label[for="${input().id}"]`).textContent?.trim()).toBe(text.noteLabel);
  });

  it('D-12 hides the note field when the role may not add notes', async () => {
    create();
    host.canAddNote.set(false);
    host.source.answerLoad({ results: [PHONE_CHANGE], next_cursor: null });
    await stable();
    expect(el().querySelector('[data-testid="chatter-note-form"]')).toBeNull();
    expect(entries()).toHaveLength(1);
  });

  it('D-07 has no attachment control', async () => {
    await loaded({ results: [PHONE_CHANGE, OLD_NOTE], next_cursor: null });
    expect(el().querySelector('input[type="file"]')).toBeNull();
    expect(el().textContent?.toLowerCase()).not.toContain('pièce jointe');
  });

  it('§9.4 a blank note shows an inline error, focuses the field and sends nothing', async () => {
    await loaded({ results: [], next_cursor: null });
    await type('   ');
    await submit();

    expect(host.source.notes).toHaveLength(0);
    expect(query(el(), '[data-testid="chatter-note-error"]').textContent?.trim()).toBe(
      text.noteRequired,
    );
    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(input());
  });

  it('§9.4 a note longer than the API limit is refused inline', async () => {
    await loaded({ results: [], next_cursor: null });
    await type('a'.repeat(NOTE_MAX_LENGTH + 1));
    expect(query(el(), '[data-testid="chatter-note-error"]').textContent?.trim()).toBe(
      text.noteTooLong(NOTE_MAX_LENGTH),
    );
    await submit();
    expect(host.source.notes).toHaveLength(0);
  });

  it('§9.4 the submit button is disabled while the note is sent (no double send)', async () => {
    await loaded({ results: [], next_cursor: null });
    await type('Dossier CNOPS complet');
    await submit();

    expect(submitButton().disabled).toBe(true);
    expect(submitButton().textContent).toContain(text.addingNote);
    submitButton().click();
    query<HTMLFormElement>(el(), '[data-testid="chatter-note-form"]').dispatchEvent(
      new Event('submit'),
    );
    await stable();
    expect(host.source.notes).toHaveLength(1);
  });

  it('§9.4 a 400 on the note text is shown under the field and keeps the draft', async () => {
    await loaded({ results: [], next_cursor: null });
    await type('Texte refusé');
    await submit();
    host.source.notes[0].response.error(
      new ApiError(400, 'validation_error', 'Données invalides.', {
        text: ['Ce champ ne peut pas contenir de données cliniques.'],
      }),
    );
    await stable();

    expect(query(el(), '[data-testid="chatter-note-error"]').textContent?.trim()).toBe(
      'Ce champ ne peut pas contenir de données cliniques.',
    );
    expect(input().value).toBe('Texte refusé');
    expect(submitButton().disabled).toBe(false);
    expect(notifications.error).not.toHaveBeenCalled();
  });

  it('§9.4 any other API error on the note shows its French message in a toast', async () => {
    await loaded({ results: [], next_cursor: null });
    await type('Note');
    await submit();
    host.source.notes[0].response.error(
      new ApiError(403, 'permission_denied', 'Vous n’avez pas les droits pour cette action.'),
    );
    await stable();

    expect(notifications.error).toHaveBeenCalledWith(
      'Vous n’avez pas les droits pour cette action.',
    );
    expect(el().querySelector('[data-testid="chatter-note-error"]')).toBeNull();
    expect(host.chatter().hasDraft()).toBe(true);
  });

  it('§9.4 skeleton only after 300 ms of loading', async () => {
    vi.useFakeTimers();
    create();
    vi.advanceTimersByTime(SKELETON_DELAY_MS - 1);
    fixture.detectChanges();
    expect(el().querySelector('[data-testid="chatter-skeleton"]')).toBeNull();
    vi.advanceTimersByTime(1);
    fixture.detectChanges();
    expect(el().querySelector('[data-testid="chatter-skeleton"]')).not.toBeNull();

    host.source.answerLoad({ results: [PHONE_CHANGE], next_cursor: null });
    fixture.detectChanges();
    expect(el().querySelector('[data-testid="chatter-skeleton"]')).toBeNull();
    expect(entries()).toHaveLength(1);
  });

  it('§9.4 a load error shows « Réessayer », which loads again', async () => {
    create();
    host.source.loads[0].response.error(new ApiError(0, 'network_error', 'Réseau'));
    await stable();

    const error = query(el(), '[data-testid="chatter-error"]');
    expect(error.textContent).toContain(text.errorTitle);
    buttonByText(error, text.retry).click();
    await stable();
    expect(host.source.loads).toHaveLength(2);

    host.source.answerLoad({ results: [PHONE_CHANGE], next_cursor: null });
    await stable();
    expect(el().querySelector('[data-testid="chatter-error"]')).toBeNull();
    expect(entries()).toHaveLength(1);
  });

  it('§9.4 empty state invites to add the first note', async () => {
    await loaded({ results: [], next_cursor: null });
    const empty = query(el(), '[data-testid="chatter-empty"]');
    expect(empty.textContent).toContain(text.emptyTitle);
    expect(empty.textContent).toContain(text.emptyBody);
  });

  it('§9.3 loads older entries with next_cursor and appends them', async () => {
    await loaded({ results: [PHONE_CHANGE], next_cursor: 'cursor-1' });

    const more = query<HTMLButtonElement>(el(), '[data-testid="chatter-more"]');
    more.click();
    await stable();
    expect(host.source.loads[1].cursor).toBe('cursor-1');
    expect(more.disabled).toBe(true);

    host.source.answerLoad({ results: [ALLERGY_CHANGE, OLD_NOTE], next_cursor: null });
    await stable();
    expect(entries().map((entry) => entry.dataset['kind'])).toEqual(['change', 'change', 'note']);
    expect(el().querySelector('[data-testid="chatter-more"]')).toBeNull();
  });

  it('§9.4 a failed older page shows an inline error and can be retried', async () => {
    await loaded({ results: [PHONE_CHANGE], next_cursor: 'cursor-1' });
    query<HTMLButtonElement>(el(), '[data-testid="chatter-more"]').click();
    await stable();
    host.source.loads[1].response.error(new ApiError(0, 'network_error', 'Réseau'));
    await stable();

    expect(query(el(), '[data-testid="chatter-more-error"]').textContent?.trim()).toBe(
      text.loadMoreError,
    );
    query<HTMLButtonElement>(el(), '[data-testid="chatter-more"]').click();
    await stable();
    expect(host.source.loads).toHaveLength(3);
    expect(entries()).toHaveLength(1);
  });
});
