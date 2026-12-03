import { signal } from '@angular/core';

import { formatTime } from '../format/format';
import { sameValue } from './form-view.model';

/** EF-36: a draft is saved every 10 s while it has changes. */
export const AUTOSAVE_INTERVAL_MS = 10_000;

/**
 * - `idle`: nothing typed since the last save; `saved`: the last save succeeded (`savedAt`);
 * - `saving`: a request is in flight; `error`: the last save failed (retried at the next
 *   tick or on `flush`); `stopped`: no more saves (stale version, finalized record) until
 *   the screen reloads the record with `reset`.
 */
export type AutosaveStatus = 'idle' | 'saving' | 'saved' | 'error' | 'stopped';

export type FieldValues = Readonly<Record<string, unknown>>;

/** Fields of `current` whose value differs from `saved` (key order does not matter). */
export function changedFields<V extends FieldValues>(current: V, saved: V): (keyof V & string)[] {
  return Object.keys(current).filter((field) => !sameValue(current[field], saved[field]));
}

export interface AutosaveOptions<V extends FieldValues> {
  /** Current value of the fields (the form's raw value). */
  readonly current: () => V;
  /**
   * The changes to send, from the current value and the last saved one: the screen leaves
   * out the fields that are not valid yet (they stay « non enregistrées »). Empty = nothing.
   */
  readonly changes: (current: V, saved: V) => Partial<V>;
  /**
   * Sends the changes (the screen adds the record's `version` and stores the new one from
   * the response, RG-26). `keepalive`: the page is being hidden or closed. Rejects with the
   * API error; return `'stop'` from `onError` to stop saving.
   */
  readonly send: (changes: Partial<V>, keepalive: boolean) => Promise<unknown>;
  /** A save failed: `'stop'` stops the autosave (stale version, record locked). */
  readonly onError?: (error: unknown) => 'stop' | 'retry';
  readonly intervalMs?: number;
}

/**
 * Autosave of a draft (kit, EF-36): every `intervalMs` while the fields differ from the
 * last saved value, sends only the changed (and valid) fields, one request at a time.
 * The saved value moves to what was *sent*, never to what is typed meanwhile, so a field
 * edited during the request stays unsaved and goes with the next save. The screen calls
 * `changed()` on every edit, `flush()` before leaving or finalizing, and
 * `flush({ keepalive: true })` when the page is hidden or closed.
 */
export class Autosave<V extends FieldValues> {
  readonly status = signal<AutosaveStatus>('idle');
  /** « HH:MM » of the last successful save (Africa/Casablanca). */
  readonly savedAt = signal<string | null>(null);
  /** The fields differ from the last saved value. */
  readonly dirty = signal(false);

  private saved: V;
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight: Promise<boolean> | null = null;

  constructor(
    private readonly options: AutosaveOptions<V>,
    saved: V,
  ) {
    this.saved = saved;
  }

  /** The last saved value (what the server holds). */
  get savedValue(): V {
    return this.saved;
  }

  /** Starts the periodic save (idempotent). */
  start(): void {
    if (this.timer !== null || this.status() === 'stopped') return;
    this.timer = setInterval(() => {
      if (this.dirty()) void this.flush();
    }, this.options.intervalMs ?? AUTOSAVE_INTERVAL_MS);
  }

  /** Stops the periodic save (screen destroyed, record finalized). */
  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** New saved value after a reload: saving resumes from it. */
  reset(saved: V): void {
    this.saved = saved;
    this.status.set('idle');
    this.changed();
  }

  /** To call on every edit: refreshes `dirty`. */
  changed(): void {
    this.dirty.set(changedFields(this.options.current(), this.saved).length > 0);
  }

  /** There are changes that are not saved yet (for the leave guard). */
  hasUnsaved(): boolean {
    this.changed();
    return this.dirty();
  }

  /**
   * Saves the pending changes now; waits for a save in flight first. Resolves `true` when
   * nothing valid is left to send, `false` when the save failed or the autosave stopped.
   */
  async flush(options: { keepalive?: boolean } = {}): Promise<boolean> {
    // One request at a time: a second one would carry the same `version` and be refused.
    while (this.inFlight) {
      await this.inFlight;
    }
    if (this.status() === 'stopped') return false;
    const changes = this.options.changes(this.options.current(), this.saved);
    if (Object.keys(changes).length === 0) {
      this.changed();
      return true;
    }
    const request = this.send(changes, options.keepalive ?? false);
    this.inFlight = request;
    try {
      return await request;
    } finally {
      if (this.inFlight === request) this.inFlight = null;
    }
  }

  private async send(changes: Partial<V>, keepalive: boolean): Promise<boolean> {
    this.status.set('saving');
    try {
      await this.options.send(changes, keepalive);
    } catch (error: unknown) {
      const next = this.options.onError?.(error) ?? 'retry';
      this.status.set(next === 'stop' ? 'stopped' : 'error');
      if (next === 'stop') this.stop();
      return false;
    }
    this.saved = { ...this.saved, ...changes };
    this.savedAt.set(formatTime(new Date()));
    this.status.set('saved');
    this.changed();
    return true;
  }
}
