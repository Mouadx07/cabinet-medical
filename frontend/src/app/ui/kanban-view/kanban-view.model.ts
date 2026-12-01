/** Colour of a column's dot or of a card tag. Every ink/tint pair is in the contrast check. */
export type KanbanTone =
  'primary' | 'accent' | 'info' | 'success' | 'warning' | 'danger' | 'neutral';

/** One column of a kanban: the cards whose field (`columnOf`) equals `key`. */
export interface KanbanColumn {
  /** Raw value of the grouping field (e.g. the appointment status `arrived`). */
  readonly key: string;
  readonly label: string;
  /** Colour of the dot before the label (decorative: the label carries the meaning). */
  readonly tone?: KanbanTone;
}

/** A card leaving one column for another. */
export interface KanbanMove<T> {
  readonly card: T;
  readonly from: string;
  readonly to: string;
}

/** A column with the cards it shows now (server state + moves in flight). */
export interface KanbanBoardColumn<T> {
  readonly column: KanbanColumn;
  readonly cards: readonly T[];
}

/**
 * Cards dealt into their columns, in the order of `cards`. `overrides` (card id → column
 * key) wins over `columnOf`: it holds the optimistic moves. A card whose column is not
 * on the board is left out (the screen asked for those columns only).
 */
export function buildBoard<T>(
  cards: readonly T[],
  columns: readonly KanbanColumn[],
  cardId: (card: T) => string,
  columnOf: (card: T) => string,
  overrides: ReadonlyMap<string, string> = new Map(),
): KanbanBoardColumn<T>[] {
  const byColumn = new Map<string, T[]>(columns.map((column) => [column.key, []]));
  for (const card of cards) {
    const key = overrides.get(cardId(card)) ?? columnOf(card);
    byColumn.get(key)?.push(card);
  }
  return columns.map((column) => ({ column, cards: byColumn.get(column.key) ?? [] }));
}

/** Key of the column `step` places after (+1) or before (-1) `key`; `null` past the edges. */
export function adjacentColumn(
  columns: readonly KanbanColumn[],
  key: string,
  step: 1 | -1,
): string | null {
  const index = columns.findIndex((column) => column.key === key);
  if (index < 0) {
    return null;
  }
  return columns[index + step]?.key ?? null;
}

/** Tailwind classes of a tone: dot fill, and tag pill (ink on tint). */
export const KANBAN_DOT_CLASS: Record<KanbanTone, string> = {
  primary: 'bg-primary',
  accent: 'bg-accent',
  info: 'bg-info',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  neutral: 'bg-text-muted',
};

/** `accent` is decorative only (never text): its tags use the primary pair. */
export const KANBAN_TAG_CLASS: Record<KanbanTone, string> = {
  primary: 'bg-primary-tint text-primary',
  accent: 'bg-primary-tint text-primary',
  info: 'bg-info-tint text-info',
  success: 'bg-success-tint text-success',
  warning: 'bg-warning-tint text-warning',
  danger: 'bg-danger-tint text-danger',
  neutral: 'bg-surface-muted text-text-muted',
};
