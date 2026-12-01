import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** Colour of a status. Every ink/tint pair is in the contrast check (scripts/check-contrast.mjs). */
export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const TONE_CLASS: Record<StatusTone, string> = {
  success: 'bg-success-tint text-success',
  warning: 'bg-warning-tint text-warning',
  danger: 'bg-danger-tint text-danger',
  info: 'bg-info-tint text-info',
  neutral: 'bg-surface-muted text-text-muted',
};

/**
 * Status pill of the view kit (lists, kanban cards, forms). The label carries the meaning;
 * the colour only repeats it (WCAG 1.4.1).
 */
@Component({
  selector: 'mc-status-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex' },
  template: `<span data-testid="status-badge" [attr.data-tone]="tone()" [class]="classes()">{{
    label()
  }}</span>`,
})
export class StatusBadge {
  readonly label = input.required<string>();
  readonly tone = input<StatusTone>('neutral');

  protected readonly classes = computed(
    () =>
      'inline-flex items-center rounded-pill px-2.5 py-1 text-12 font-semibold whitespace-nowrap ' +
      TONE_CLASS[this.tone()],
  );
}
