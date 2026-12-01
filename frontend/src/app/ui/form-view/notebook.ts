import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  contentChildren,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';

let nextId = 0;

/**
 * DOM event dispatched (bubbling) on a field inside a hidden notebook page: the page that
 * contains it opens, so the field can then take the focus (first error on submit, §9.4).
 */
export const REVEAL_EVENT = 'mc-reveal';

/** Opens the notebook pages that contain `element` (no-op outside a notebook). */
export function revealElement(element: Element): void {
  element.dispatchEvent(new CustomEvent(REVEAL_EVENT, { bubbles: true }));
}

/** One page of `mc-notebook`: its label is the tab, its content the panel. */
@Component({
  selector: 'mc-notebook-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'tabpanel',
    tabindex: '0',
    class: 'block pt-4 focus-visible:outline-2 focus-visible:outline-primary',
    '[id]': 'notebook.panelId(this)',
    '[attr.aria-labelledby]': 'notebook.tabId(this)',
    '[hidden]': 'notebook.active() !== pageId()',
    '(mc-reveal)': 'notebook.select(pageId())',
  },
  template: `<ng-content />`,
})
export class NotebookPage {
  /** Stable id of the page (« dossier »), also used in the DOM ids. */
  readonly pageId = input.required<string>();
  readonly label = input.required<string>();

  protected readonly notebook = inject(Notebook);
}

/**
 * Notebook tabs of a form sheet (cahier §9.3 « onglets »): WAI-ARIA tabs with a roving tab
 * stop, ← / → / Home / End between tabs. Hidden pages stay in the DOM (their fields keep
 * their state). Use with `mc-notebook-page` children.
 */
@Component({
  selector: 'mc-notebook',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div
      role="tablist"
      [attr.aria-label]="label()"
      class="flex flex-wrap gap-x-5 border-b border-border text-14"
    >
      @for (page of pages(); track page.pageId()) {
        <button
          type="button"
          role="tab"
          data-testid="notebook-tab"
          [id]="tabId(page)"
          [attr.aria-selected]="page.pageId() === active()"
          [attr.aria-controls]="panelId(page)"
          [attr.tabindex]="page.pageId() === active() ? 0 : -1"
          class="-mb-px shrink-0 border-b-2 py-2.5 transition-colors duration-fast"
          [class]="
            page.pageId() === active()
              ? 'border-primary font-semibold text-primary'
              : 'border-transparent text-text-muted hover:text-text'
          "
          (click)="select(page.pageId())"
          (keydown)="onKey($event)"
        >
          {{ page.label() }}
        </button>
      }
    </div>
    <ng-content />
  `,
})
export class Notebook {
  /** Accessible name of the tab list (« Dossier du patient »). */
  readonly label = input.required<string>();
  /** Page shown first (its `pageId`); the first page when null. */
  readonly selected = input<string | null>(null);
  readonly selectedChange = output<string>();

  protected readonly pages = contentChildren(NotebookPage);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly uid = `mc-notebook-${nextId++}`;

  private readonly chosen = linkedSignal<string | null>(() => this.selected());
  /** Id of the page shown. */
  readonly active = computed(() => {
    const pages = this.pages();
    const chosen = this.chosen();
    return pages.some((page) => page.pageId() === chosen) ? chosen : (pages[0]?.pageId() ?? null);
  });

  tabId(page: NotebookPage): string {
    return `${this.uid}-tab-${page.pageId()}`;
  }

  panelId(page: NotebookPage): string {
    return `${this.uid}-panel-${page.pageId()}`;
  }

  select(pageId: string): void {
    if (pageId !== this.active()) {
      this.chosen.set(pageId);
      this.selectedChange.emit(pageId);
    }
  }

  protected onKey(event: KeyboardEvent): void {
    const pages = this.pages();
    const index = pages.findIndex((page) => page.pageId() === this.active());
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % pages.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + pages.length) % pages.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = pages.length - 1;
    else return;
    event.preventDefault();
    const page = pages[next];
    this.select(page.pageId());
    const id = this.tabId(page);
    [...this.host.nativeElement.querySelectorAll<HTMLElement>('[role="tab"]')]
      .find((tab) => tab.id === id)
      ?.focus();
  }
}
