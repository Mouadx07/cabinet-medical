import { KanbanColumn, adjacentColumn, buildBoard } from './kanban-view.model';

interface Card {
  readonly id: string;
  readonly status: string;
}

const COLUMNS: KanbanColumn[] = [
  { key: 'confirmed', label: 'Confirmé' },
  { key: 'arrived', label: 'Arrivé' },
  { key: 'done', label: 'Terminé' },
];
const CARDS: Card[] = [
  { id: '1', status: 'arrived' },
  { id: '2', status: 'confirmed' },
  { id: '3', status: 'arrived' },
  { id: '4', status: 'cancelled' },
];
const id = (card: Card) => card.id;
const status = (card: Card) => card.status;

describe('kanban view model (cahier §9.3)', () => {
  it('test_s9_3_build_board_deals_cards_into_columns_in_order', () => {
    const board = buildBoard(CARDS, COLUMNS, id, status);
    expect(board.map((lane) => [lane.column.key, lane.cards.map(id)])).toEqual([
      ['confirmed', ['2']],
      ['arrived', ['1', '3']],
      ['done', []],
    ]);
  });

  it('test_s9_3_build_board_drops_cards_of_columns_not_on_the_board', () => {
    const board = buildBoard(CARDS, COLUMNS, id, status);
    expect(board.flatMap((lane) => lane.cards.map(id))).not.toContain('4');
  });

  it('test_s9_3_build_board_overrides_win_over_the_field', () => {
    const board = buildBoard(CARDS, COLUMNS, id, status, new Map([['1', 'done']]));
    expect(board[1].cards.map(id)).toEqual(['3']);
    expect(board[2].cards.map(id)).toEqual(['1']);
  });

  it('test_s9_3_adjacent_column_stops_at_the_edges', () => {
    expect(adjacentColumn(COLUMNS, 'confirmed', 1)).toBe('arrived');
    expect(adjacentColumn(COLUMNS, 'arrived', -1)).toBe('confirmed');
    expect(adjacentColumn(COLUMNS, 'confirmed', -1)).toBeNull();
    expect(adjacentColumn(COLUMNS, 'done', 1)).toBeNull();
    expect(adjacentColumn(COLUMNS, 'unknown', 1)).toBeNull();
  });
});
