import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { LucideCheck, LucideRotateCw } from '@lucide/angular';

import { fr } from '../../i18n/fr';
import { AutosaveStatus } from './autosave';

/**
 * Autosave indicator of a draft (kit, EF-36 « Enregistré à HH:MM »):
 * saving, saved at HH:MM, changes not saved yet, or a failed save with « Réessayer ».
 * Announced politely to screen readers.
 */
@Component({
  selector: 'mc-save-indicator',
  imports: [LucideCheck, LucideRotateCw],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex items-center gap-2 text-12 font-medium' },
  template: `
    <span aria-live="polite" data-testid="save-indicator" [attr.data-state]="state()">
      @switch (state()) {
        @case ('saving') {
          <span class="text-text-muted">{{ text.saving }}</span>
        }
        @case ('error') {
          <span class="rounded-pill bg-danger-tint px-2.5 py-1 text-danger">{{ text.failed }}</span>
        }
        @case ('dirty') {
          <span class="rounded-pill bg-warning-tint px-2.5 py-1 text-warning">{{
            text.dirty
          }}</span>
        }
        @case ('saved') {
          <span class="inline-flex items-center gap-1 text-success">
            <svg lucideCheck [size]="13" [strokeWidth]="2.5" aria-hidden="true"></svg>
            {{ savedLabel()(savedAt()!) }}
          </span>
        }
      }
    </span>
    @if (state() === 'error') {
      <button
        type="button"
        data-testid="save-retry"
        class="inline-flex items-center gap-1 rounded-control px-2 py-1 text-12 font-semibold text-primary hover:bg-surface-muted"
        (click)="retry.emit()"
      >
        <svg lucideRotateCw [size]="12" aria-hidden="true"></svg>{{ text.retry }}
      </button>
    }
  `,
})
export class SaveIndicator {
  readonly status = input.required<AutosaveStatus>();
  readonly savedAt = input<string | null>(null);
  /** There are changes not saved yet. */
  readonly dirty = input(false);
  /** Sentence of a successful save (default « Enregistré à 10:51 », EF-36). */
  readonly savedLabel = input<(time: string) => string>(fr.saveIndicator.savedAt);
  readonly retry = output();

  protected readonly text = fr.saveIndicator;
  protected readonly state = computed(() => {
    const status = this.status();
    if (status === 'saving' || status === 'error') return status;
    if (this.dirty()) return 'dirty';
    return this.savedAt() ? 'saved' : 'none';
  });
}
