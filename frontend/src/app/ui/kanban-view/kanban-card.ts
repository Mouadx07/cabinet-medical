import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideClock } from '@lucide/angular';

import { initials } from '../list-view/list-view.model';
import { KANBAN_TAG_CLASS, KanbanTone } from './kanban-view.model';

export interface KanbanTag {
  readonly label: string;
  readonly tone?: KanbanTone;
}

/** Chip at the right of the tags: waiting time, « Facturé »… */
export interface KanbanStatus {
  readonly label: string;
  readonly tone?: KanbanTone;
  /** Clock icon before the label (durations). */
  readonly clock?: boolean;
}

/**
 * Card body of the kanban view (cahier §9.3: avatar, coloured tags, status), drawn from
 * the approved waiting-room mockup. The action button is projected (`<ng-content>`).
 * Used inside the `mcKanbanCard` template of `mc-kanban-view`.
 */
@Component({
  selector: 'mc-kanban-card',
  imports: [LucideClock, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-2.5' },
  template: `
    <div class="flex items-center gap-2.5">
      <span
        data-testid="card-avatar"
        class="inline-flex size-[34px] shrink-0 items-center justify-center rounded-control bg-primary-tint text-12 font-bold text-primary"
        aria-hidden="true"
        >{{ avatar() }}</span
      >
      <div class="min-w-0 leading-[1.35]">
        @if (target(); as url) {
          <a
            data-testid="card-title"
            [routerLink]="url"
            class="block truncate rounded-chip text-14 font-semibold text-text hover:text-primary"
            >{{ title() }}</a
          >
        } @else {
          <span data-testid="card-title" class="block truncate text-14 font-semibold text-text">{{
            title()
          }}</span>
        }
        @if (subtitle()) {
          <span class="block truncate text-12 text-text-muted">{{ subtitle() }}</span>
        }
      </div>
    </div>
    @if (tags().length > 0 || status()) {
      <div class="flex flex-wrap items-center gap-1.5">
        @for (tag of tags(); track $index) {
          <span
            data-testid="card-tag"
            [attr.data-tone]="tag.tone ?? 'primary'"
            [class]="tagClass(tag.tone) + ' rounded-pill px-2 py-[3px] text-[11px] font-semibold'"
            >{{ tag.label }}</span
          >
        }
        @if (status(); as chip) {
          <span
            data-testid="card-status"
            [attr.data-tone]="chip.tone ?? 'neutral'"
            [class]="
              tagClass(chip.tone ?? 'neutral') +
              ' ms-auto inline-flex items-center gap-1 rounded-pill px-2 py-[3px] text-12 font-semibold tabular-nums'
            "
          >
            @if (chip.clock) {
              <svg lucideClock [size]="12" [strokeWidth]="2.5" aria-hidden="true"></svg>
            }
            {{ chip.label }}
          </span>
        }
      </div>
    }
    <ng-content />
  `,
})
export class KanbanCard {
  readonly title = input.required<string>();
  readonly subtitle = input('');
  /** Initials tile; default: initials of the title. */
  readonly initials = input<string | null>(null);
  /** Opens the record (e.g. the patient form). */
  readonly link = input<string | null>(null);
  readonly tags = input<readonly KanbanTag[]>([]);
  readonly status = input<KanbanStatus | null>(null);

  protected readonly avatar = computed(() => this.initials() ?? initials(this.title()));

  private readonly router = inject(Router);
  /** Parsed, so a link with a query string or fragment is not percent-encoded. */
  protected readonly target = computed(() => {
    const link = this.link();
    return link ? this.router.parseUrl(link) : null;
  });

  protected tagClass(tone: KanbanTone | undefined): string {
    return KANBAN_TAG_CLASS[tone ?? 'primary'];
  }
}
