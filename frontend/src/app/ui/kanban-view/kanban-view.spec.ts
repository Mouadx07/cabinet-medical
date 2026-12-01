import { CdkDrag, CdkDragDrop, CdkDropList } from '@angular/cdk/drag-drop';
import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { Observable, Subject } from 'rxjs';

import { settle } from '../../core/auth/testing/auth-fakes';
import { ApiError } from '../../core/http/api-error';
import { NotificationService } from '../../core/notifications/notification.service';
import { fr } from '../../i18n/fr';
import { query, required } from '../../testing/dom';
import { SKELETON_DELAY_MS } from '../states/loading';
import { KanbanCard, KanbanStatus, KanbanTag } from './kanban-card';
import { KanbanCardTemplate, KanbanTransition, KanbanView } from './kanban-view';
import { KanbanColumn, KanbanMove } from './kanban-view.model';

const text = fr.kanbanView;

interface Visit {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly tags: KanbanTag[];
  readonly chip: KanbanStatus | null;
}

const COLUMNS: KanbanColumn[] = [
  { key: 'confirmed', label: 'Confirmé', tone: 'info' },
  { key: 'arrived', label: 'Arrivé', tone: 'accent' },
  { key: 'in_consultation', label: 'En consultation', tone: 'primary' },
  { key: 'done', label: 'Terminé', tone: 'success' },
];

function visit(id: string, name: string, status: string): Visit {
  return {
    id,
    name,
    status,
    tags: [{ label: 'CNSS' }, { label: 'Allergie', tone: 'danger' }],
    chip: { label: '18 min', tone: 'warning', clock: true },
  };
}

const VISITS: Visit[] = [
  visit('1', 'Nadia El Fassi', 'confirmed'),
  visit('2', 'Adam Chraibi', 'confirmed'),
  visit('3', 'Youssef Amrani', 'arrived'),
  visit('4', 'Omar Idrissi', 'in_consultation'),
];

@Component({
  imports: [KanbanView, KanbanCardTemplate, KanbanCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-kanban-view
      caption="Salle d’attente du jour"
      [columns]="columns"
      [cards]="cards()"
      [cardId]="cardId"
      [cardLabel]="cardLabel"
      [columnOf]="columnOf"
      [transition]="transition()"
      [canDrop]="canDrop()"
      [movedMessage]="movedMessage"
      [loading]="loading()"
      [error]="error()"
      emptyTitle="Aucun rendez-vous aujourd’hui"
      emptyBody="Les rendez-vous du jour apparaîtront ici."
      emptyActionLabel="Planifier un rendez-vous"
      (moved)="moves.push($event)"
      (retry)="retries = retries + 1"
      (create)="creates = creates + 1"
    >
      <ng-template [mcKanbanCard]="cards()" let-card let-move="move" let-pending="pending">
        <mc-kanban-card
          [title]="card.name"
          subtitle="10:20 · Suivi tension"
          [link]="'/patients/' + card.id + '?tab=dossier#allergies'"
          [tags]="card.tags"
          [status]="card.chip"
        >
          <button type="button" data-testid="arrive" [disabled]="pending" (click)="move('arrived')">
            Marquer arrivé
          </button>
        </mc-kanban-card>
      </ng-template>
    </mc-kanban-view>
  `,
})
class HostPage {
  readonly columns = COLUMNS;
  readonly cards = signal<readonly Visit[]>(VISITS);
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly calls: KanbanMove<Visit>[] = [];
  readonly responses: Subject<unknown>[] = [];
  /** Fake transition API: each call returns a subject the test answers. */
  readonly fakeTransition: KanbanTransition<Visit> = (move) => {
    this.calls.push(move);
    const response = new Subject<unknown>();
    this.responses.push(response);
    return response;
  };
  readonly transition = signal<KanbanTransition<Visit> | null>(this.fakeTransition);
  readonly canDrop = signal<((move: KanbanMove<Visit>) => boolean) | null>(null);
  readonly cardId = (card: Visit) => card.id;
  readonly cardLabel = (card: Visit) => card.name;
  readonly columnOf = (card: Visit) => card.status;
  readonly movedMessage = (move: KanbanMove<Visit>) =>
    `Rendez-vous de ${move.card.name} passé à « ${move.to} ».`;
  readonly moves: KanbanMove<Visit>[] = [];
  retries = 0;
  creates = 0;
}

describe('KanbanView (cahier §9.3, §9.4)', () => {
  let fixture: ComponentFixture<HostPage>;
  let host: HostPage;
  let notifications: { success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    notifications = { success: vi.fn(), error: vi.fn() };
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: NotificationService, useValue: notifications }],
    });
    fixture = TestBed.createComponent(HostPage);
    host = fixture.componentInstance;
    fixture.detectChanges();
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

  function column(key: string): HTMLElement {
    return query(el(), `[data-testid="kanban-column"][data-column="${key}"]`);
  }

  function idsIn(key: string): string[] {
    return [...column(key).querySelectorAll<HTMLElement>('[data-testid="kanban-card"]')].map(
      (card) => card.dataset['cardId'] ?? '',
    );
  }

  function count(key: string): string {
    return query(column(key), '[data-testid="column-count"]').textContent?.trim() ?? '';
  }

  function cardEl(id: string): HTMLElement {
    return query(el(), `[data-card-id="${id}"]`);
  }

  function cardOf(id: string): Visit {
    return required(
      host.cards().find((card) => card.id === id),
      `Carte ${id}`,
    );
  }

  function dropList(key: string): CdkDropList<string> {
    const lists = fixture.debugElement
      .queryAll(By.directive(CdkDropList))
      .map((debug) => debug.injector.get<CdkDropList<string>>(CdkDropList));
    return required(
      lists.find((list) => list.data === key),
      `Colonne ${key}`,
    );
  }

  function dragOf(id: string): CdkDrag<Visit> {
    return fixture.debugElement
      .query(By.css(`[data-card-id="${id}"]`))
      .injector.get<CdkDrag<Visit>>(CdkDrag);
  }

  /** jsdom cannot drag: emit the CDK drop event the way a real drop does. */
  function drop(id: string, from: string, to: string): void {
    const event = {
      item: { data: cardOf(id) },
      container: dropList(to),
      previousContainer: dropList(from),
    } as unknown as CdkDragDrop<string, string, Visit>;
    dropList(to).dropped.emit(event);
    fixture.detectChanges();
  }

  function announced(): string {
    return query(el(), '[data-testid="kanban-announcer"]').textContent?.trim() ?? '';
  }

  it('test_s9_3_cards_grouped_by_column_with_counts', () => {
    expect(
      [...el().querySelectorAll<HTMLElement>('[data-testid="kanban-column"]')].map(
        (section) => section.dataset['column'],
      ),
    ).toEqual(['confirmed', 'arrived', 'in_consultation', 'done']);
    expect(idsIn('confirmed')).toEqual(['1', '2']);
    expect(idsIn('arrived')).toEqual(['3']);
    expect(count('confirmed')).toBe('2');
    expect(count('arrived')).toBe('1');
    expect(count('done')).toBe('0');
    expect(query(column('confirmed'), 'h2').textContent).toContain(text.count(2));
    expect(query(column('done'), '[data-testid="column-empty"]').textContent).toContain(
      text.emptyColumn,
    );
    expect(query(el(), '[role="region"]').getAttribute('aria-label')).toBe(
      'Salle d’attente du jour',
    );
  });

  it('test_s9_3_board_scroller_contains_its_screen_reader_counts', () => {
    // An absolute sr-only count escaped the horizontal scroller and widened the page at
    // 768 px: the scroller must be the containing block of everything inside it.
    const scroller = query(el(), '[data-testid="kanban-board"]').parentElement;
    expect(scroller?.classList).toContain('overflow-x-auto');
    expect(scroller?.classList).toContain('relative');
  });

  it('test_s9_3_card_template_slot_renders_avatar_tags_status', () => {
    const card = cardEl('3');
    expect(card.getAttribute('aria-label')).toBe('Youssef Amrani');
    expect(query(card, '[data-testid="card-avatar"]').textContent?.trim()).toBe('YA');
    expect(query(card, '[data-testid="card-title"]').textContent?.trim()).toBe('Youssef Amrani');
    const tags = [...card.querySelectorAll<HTMLElement>('[data-testid="card-tag"]')];
    expect(tags.map((tag) => [tag.textContent?.trim(), tag.dataset['tone']])).toEqual([
      ['CNSS', 'primary'],
      ['Allergie', 'danger'],
    ]);
    const status = query(card, '[data-testid="card-status"]');
    expect(status.textContent?.trim()).toBe('18 min');
    expect(status.dataset['tone']).toBe('warning');
    expect(status.querySelector('svg')).not.toBeNull();
    expect(query(card, '[data-testid="arrive"]').textContent?.trim()).toBe('Marquer arrivé');
  });

  it('test_s9_3_card_title_link_keeps_query_and_fragment', () => {
    // Regression: a string routerLink percent-encoded « ? » and « # ».
    const title = query<HTMLAnchorElement>(cardEl('3'), '[data-testid="card-title"]');
    expect(title.getAttribute('href')).toBe('/patients/3?tab=dossier#allergies');
  });

  it('test_s9_3_drop_calls_transition_and_keeps_card_in_target_on_success', async () => {
    drop('1', 'confirmed', 'arrived');
    expect(host.calls).toEqual([{ card: cardOf('1'), from: 'confirmed', to: 'arrived' }]);
    // Optimistic: the card is in its target at once, busy until the server answers.
    expect(idsIn('arrived')).toEqual(['1', '3']);
    expect(count('confirmed')).toBe('1');
    expect(count('arrived')).toBe('2');
    expect(cardEl('1').getAttribute('aria-busy')).toBe('true');
    expect(announced()).toBe(text.moving('Nadia El Fassi', 'Arrivé'));

    host.responses[0].next({ status: 'arrived' });
    host.responses[0].complete();
    await stable();
    expect(idsIn('arrived')).toEqual(['1', '3']);
    expect(cardEl('1').getAttribute('aria-busy')).toBe('false');
    expect(dragOf('1').disabled).toBe(false);
    expect(notifications.success).toHaveBeenCalledWith(
      'Rendez-vous de Nadia El Fassi passé à « arrived ».',
    );
    expect(notifications.error).not.toHaveBeenCalled();
    expect(host.moves).toEqual([{ card: cardOf('1'), from: 'confirmed', to: 'arrived' }]);
    expect(announced()).toBe('Rendez-vous de Nadia El Fassi passé à « arrived ».');

    // The screen refetches: the server's state takes over the optimistic one.
    host.cards.update((cards) =>
      cards.map((card) => (card.id === '1' ? { ...card, status: 'arrived' } : card)),
    );
    fixture.detectChanges();
    expect(idsIn('arrived')).toEqual(['1', '3']);
    expect(count('arrived')).toBe('2');
  });

  it('test_rg12_s9_3_refused_transition_409_rolls_card_back_and_shows_toast', async () => {
    drop('1', 'confirmed', 'done');
    expect(idsIn('done')).toEqual(['1']);
    expect(idsIn('confirmed')).toEqual(['2']);

    host.responses[0].error(
      new ApiError(409, 'invalid_transition', 'Transition non permise pour ce rendez-vous.'),
    );
    await stable();
    expect(idsIn('confirmed')).toEqual(['1', '2']);
    expect(idsIn('done')).toEqual([]);
    expect(count('confirmed')).toBe('2');
    expect(count('done')).toBe('0');
    expect(cardEl('1').getAttribute('aria-busy')).toBe('false');
    expect(notifications.error).toHaveBeenCalledWith('Transition non permise pour ce rendez-vous.');
    expect(notifications.success).not.toHaveBeenCalled();
    expect(host.moves).toEqual([]);
    expect(announced()).toBe(text.rolledBack('Nadia El Fassi', 'Confirmé'));
  });

  it('test_rg26_s9_3_stale_version_409_rolls_card_back_with_its_message', async () => {
    drop('3', 'arrived', 'in_consultation');
    host.responses[0].error(
      new ApiError(
        409,
        'stale_version',
        'Modifié par Salma Idrissi à 10:42',
        {},
        {
          modified_by: 'Salma Idrissi',
        },
      ),
    );
    await stable();
    expect(idsIn('arrived')).toEqual(['3']);
    expect(notifications.error).toHaveBeenCalledWith('Modifié par Salma Idrissi à 10:42');
  });

  it('test_s9_3_card_is_disabled_while_transition_pending', async () => {
    drop('1', 'confirmed', 'arrived');
    expect(dragOf('1').disabled).toBe(true);
    expect(dragOf('2').disabled).toBe(false);
    expect(cardEl('1').classList).toContain('opacity-60');
    expect(query<HTMLButtonElement>(cardEl('1'), '[data-testid="arrive"]').disabled).toBe(true);

    // A second drop of the same card while the first is pending is ignored.
    drop('1', 'arrived', 'in_consultation');
    expect(host.calls).toHaveLength(1);
    expect(idsIn('arrived')).toEqual(['1', '3']);

    host.responses[0].error(new ApiError(409, 'invalid_transition', 'Refusé.'));
    await stable();
    expect(dragOf('1').disabled).toBe(false);
  });

  it('test_s9_3_drop_in_same_column_or_forbidden_target_does_not_call_transition', () => {
    host.canDrop.set((move) => move.to !== 'done');
    fixture.detectChanges();
    const predicate = dropList('done').enterPredicate;
    expect(predicate(dragOf('1'), dropList('done'))).toBe(false);
    expect(predicate(dragOf('1'), dropList('arrived'))).toBe(true);

    drop('1', 'confirmed', 'confirmed');
    drop('1', 'confirmed', 'done');
    expect(host.calls).toEqual([]);
    expect(idsIn('confirmed')).toEqual(['1', '2']);
  });

  it('test_s9_3_401_rolls_back_without_toast', async () => {
    host.transition.set(() =>
      Promise.reject(new ApiError(401, 'not_authenticated', 'Session expirée.')),
    );
    fixture.detectChanges();
    drop('1', 'confirmed', 'arrived');
    await stable();
    expect(idsIn('confirmed')).toEqual(['1', '2']);
    expect(notifications.error).not.toHaveBeenCalled();
  });

  it('test_s9_3_transition_throwing_or_completing_empty_is_handled', async () => {
    host.transition.set(() => {
      throw new Error('bug');
    });
    fixture.detectChanges();
    drop('1', 'confirmed', 'arrived');
    await stable();
    expect(idsIn('confirmed')).toEqual(['1', '2']);
    expect(notifications.error).toHaveBeenCalledWith(fr.errors.server_error);

    host.transition.set(() => new Observable<never>((subscriber) => subscriber.complete()));
    fixture.detectChanges();
    drop('2', 'confirmed', 'arrived');
    await stable();
    expect(idsIn('arrived')).toEqual(['2', '3']);
    expect(host.moves).toHaveLength(1);
  });

  it('test_s9_3_card_template_move_runs_the_same_flow', async () => {
    query<HTMLButtonElement>(cardEl('2'), '[data-testid="arrive"]').click();
    fixture.detectChanges();
    expect(host.calls).toEqual([{ card: cardOf('2'), from: 'confirmed', to: 'arrived' }]);
    expect(idsIn('arrived')).toEqual(['2', '3']);
    host.responses[0].error(new ApiError(409, 'invalid_transition', 'Refusé.'));
    await stable();
    expect(idsIn('confirmed')).toEqual(['1', '2']);
  });

  it('test_enf19_s9_3_keyboard_alt_arrows_move_card', async () => {
    const card = cardEl('3');
    expect(card.tabIndex).toBe(0);
    const hintId = required(card.getAttribute('aria-describedby'), 'aria-describedby');
    expect(query(el(), `#${hintId}`).textContent).toContain(text.keyboardHint);

    card.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(host.calls).toEqual([]); // no Alt: arrows keep their usual role

    card.focus();
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    card.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await stable();
    expect(host.calls).toEqual([{ card: cardOf('3'), from: 'arrived', to: 'in_consultation' }]);
    expect(idsIn('in_consultation')).toEqual(['3', '4']);
    expect(document.activeElement).toBe(cardEl('3'));

    host.responses[0].error(new ApiError(409, 'invalid_transition', 'Refusé.'));
    await stable();
    expect(idsIn('arrived')).toEqual(['3']);
    expect(document.activeElement).toBe(cardEl('3'));

    cardEl('1').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true }),
    );
    expect(host.calls).toHaveLength(1); // first column: nothing to the left
  });

  it('test_s9_3_new_cards_input_replaces_optimistic_state', async () => {
    drop('1', 'confirmed', 'arrived');
    host.responses[0].complete();
    await stable();
    expect(idsIn('arrived')).toEqual(['1', '3']);

    // Fresh data from the server still has the card in « Confirmé »: the server wins.
    host.cards.set([...VISITS]);
    fixture.detectChanges();
    expect(idsIn('confirmed')).toEqual(['1', '2']);
    expect(idsIn('arrived')).toEqual(['3']);
  });

  it('test_s9_3_read_only_board_without_transition', () => {
    host.transition.set(null);
    fixture.detectChanges();
    expect(dropList('confirmed').disabled).toBe(true);
    expect(dragOf('1').disabled).toBe(true);
    expect(cardEl('1').hasAttribute('aria-describedby')).toBe(false);
    cardEl('1').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true }),
    );
    query<HTMLButtonElement>(cardEl('1'), '[data-testid="arrive"]').click();
    fixture.detectChanges();
    expect(host.calls).toEqual([]);
    expect(idsIn('confirmed')).toEqual(['1', '2']);
  });

  it('test_s9_4_skeleton_after_300ms_keeps_board_until_then', () => {
    vi.useFakeTimers();
    host.loading.set(true);
    fixture.detectChanges();
    expect(el().querySelector('[data-testid="skeleton-card"]')).toBeNull();
    expect(idsIn('confirmed')).toEqual(['1', '2']);
    expect(query(el(), '[role="region"]').getAttribute('aria-busy')).toBe('true');

    vi.advanceTimersByTime(SKELETON_DELAY_MS - 1);
    fixture.detectChanges();
    expect(el().querySelector('[data-testid="skeleton-card"]')).toBeNull();

    vi.advanceTimersByTime(1);
    fixture.detectChanges();
    expect(el().querySelectorAll('[data-testid="skeleton-card"]')).toHaveLength(8);
    expect(el().querySelector('[data-testid="kanban-card"]')).toBeNull();
    expect(count('confirmed')).toBe('–');

    host.loading.set(false);
    fixture.detectChanges();
    expect(el().querySelector('[data-testid="skeleton-card"]')).toBeNull();
    expect(idsIn('confirmed')).toEqual(['1', '2']);
  });

  it('test_s9_4_error_shows_retry', () => {
    host.error.set(true);
    fixture.detectChanges();
    const error = query(el(), '[data-testid="kanban-error"]');
    expect(error.getAttribute('role')).toBe('alert');
    expect(error.textContent).toContain(text.errorTitle);
    expect(el().querySelector('[data-testid="kanban-board"]')).toBeNull();
    query<HTMLButtonElement>(error, '[data-testid="retry"]').click();
    expect(host.retries).toBe(1);
  });

  it('test_s9_4_empty_board_shows_call_to_action', () => {
    host.cards.set([]);
    fixture.detectChanges();
    const empty = query(el(), '[data-testid="kanban-empty"]');
    expect(empty.textContent).toContain('Aucun rendez-vous aujourd’hui');
    expect(empty.textContent).toContain('Les rendez-vous du jour apparaîtront ici.');
    query<HTMLButtonElement>(empty, '[data-testid="empty-action"]').click();
    expect(host.creates).toBe(1);

    host.loading.set(true);
    fixture.detectChanges();
    expect(el().querySelector('[data-testid="kanban-empty"]')).toBeNull(); // not while loading
  });
});
