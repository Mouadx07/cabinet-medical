import { Injectable, signal } from '@angular/core';

/** The assistant's generations that run on the local model (§7.1 IA-F1, IA-F3). */
export type AiTask = 'draft' | 'summary';

/**
 * Which generation of the local assistant this screen is waiting for (D-61). The local model
 * runs one generation at a time: while the SOAP draft runs, « Générer la synthèse » waits,
 * and the other way round. The ai-service enforces the same rule (`ai_busy`), also across
 * tabs and users; this only spares the doctor a request bound to fail. UI state only.
 */
@Injectable({ providedIn: 'root' })
export class AiActivity {
  private readonly task = signal<AiTask | null>(null);

  /** The generation in progress, or null. */
  readonly running = this.task.asReadonly();

  start(task: AiTask): void {
    this.task.set(task);
  }

  /** Ends `task`; a no-op when another generation holds the assistant. */
  stop(task: AiTask): void {
    if (this.task() === task) this.task.set(null);
  }
}
