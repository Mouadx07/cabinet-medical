import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';

import { fr } from '../../i18n/fr';
import { INPUT_CLASS } from './form-field';

/** Wait after the last key before searching (one request per pause, not per key). */
export const AUTOCOMPLETE_DEBOUNCE_MS = 250;
export const AUTOCOMPLETE_MIN_CHARS = 2;

const text = fr.autocomplete;

/** One suggestion as the kit shows it; `value` is what the screen gets back. */
export interface AutocompleteOption<T> {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly value: T;
}

type SearchState = 'idle' | 'loading' | 'done' | 'error';

let nextId = 0;

/**
 * Text input with suggestions (ARIA 1.2 combobox + listbox), used inside an
 * `mc-form-field` whose `fieldId` equals `inputId`. The text stays free: choosing a
 * suggestion emits `selected`, typing emits `typed` (the screen forgets its previous
 * choice). Searches start at 2 characters, 250 ms after the last key; an answer to an
 * older term is ignored. Keyboard: ↓/↑ move, Entrée chooses, Échap closes.
 */
@Component({
  selector: 'mc-autocomplete',
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative block' },
  template: `
    <input
      [id]="inputId()"
      type="text"
      role="combobox"
      autocomplete="off"
      aria-autocomplete="list"
      [attr.aria-expanded]="expanded()"
      [attr.aria-controls]="listId"
      [attr.aria-activedescendant]="activeId()"
      [attr.aria-invalid]="invalid() ? true : null"
      [attr.aria-describedby]="describedBy()"
      [attr.placeholder]="placeholder() || null"
      [attr.maxlength]="maxLength()"
      [readOnly]="readonly()"
      [formControl]="control()"
      [class]="inputClass"
      (input)="onInput()"
      (keydown)="onKeydown($event)"
      (blur)="close()"
    />
    <div
      [id]="listId"
      role="listbox"
      [attr.aria-label]="listLabel()"
      [hidden]="!expanded()"
      data-testid="autocomplete-list"
      class="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-control border border-border bg-surface py-1 shadow-overlay"
    >
      @for (option of options(); track option.id; let index = $index) {
        <div
          role="option"
          [id]="optionId(index)"
          [attr.aria-selected]="index === active()"
          data-testid="autocomplete-option"
          class="cursor-pointer px-3 py-2 text-sm text-text"
          [class.bg-primary-tint]="index === active()"
          (mousedown)="$event.preventDefault(); choose(index)"
        >
          <span class="block font-medium">{{ option.label }}</span>
          @if (option.hint) {
            <span class="block text-12 text-text-muted">{{ option.hint }}</span>
          }
        </div>
      }
    </div>
    @if (open() && message(); as line) {
      <p
        data-testid="autocomplete-message"
        class="absolute inset-x-0 top-full z-30 mt-1 rounded-control border border-border bg-surface px-3 py-2 text-13 text-text-muted shadow-overlay"
      >
        {{ line }}
      </p>
    }
    <span class="sr-only" role="status" aria-live="polite">{{ status() }}</span>
  `,
})
export class Autocomplete<T> {
  readonly inputId = input.required<string>();
  readonly control = input.required<FormControl<string>>();
  /** Suggestions for a term (2 characters or more). A rejection shows « indisponible ». */
  readonly search = input.required<(term: string) => Promise<readonly AutocompleteOption<T>[]>>();
  readonly listLabel = input.required<string>();
  readonly placeholder = input('');
  readonly maxLength = input<number | null>(null);
  readonly invalid = input(false);
  readonly describedBy = input<string | null>(null);
  readonly readonly = input(false);
  /** Shown when nothing matches (e.g. « le texte saisi sera utilisé tel quel »). */
  readonly noMatch = input<string>(text.noMatch);

  readonly selected = output<T>();
  /** The user changed the text by hand. */
  readonly typed = output<string>();

  protected readonly inputClass = INPUT_CLASS;
  protected readonly listId = `mc-autocomplete-${nextId++}-list`;
  protected readonly options = signal<readonly AutocompleteOption<T>[]>([]);
  protected readonly active = signal(-1);
  protected readonly open = signal(false);
  private readonly state = signal<SearchState>('idle');
  private timer: ReturnType<typeof setTimeout> | null = null;
  private token = 0;

  protected readonly expanded = computed(() => this.open() && this.options().length > 0);
  protected readonly activeId = computed(() =>
    this.expanded() && this.active() >= 0 ? this.optionId(this.active()) : null,
  );
  protected readonly message = computed(() => {
    const state = this.state();
    if (state === 'loading' && this.options().length === 0) return text.searching;
    if (state === 'error') return text.unavailable;
    if (state === 'done' && this.options().length === 0) return this.noMatch();
    return null;
  });
  protected readonly status = computed(() => {
    if (!this.open() || this.state() !== 'done') return '';
    const count = this.options().length;
    return count > 0 ? text.count(count) : this.noMatch();
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cancel());
  }

  protected optionId(index: number): string {
    return `${this.listId}-option-${index}`;
  }

  protected onInput(): void {
    const term = this.control().value.trim();
    this.typed.emit(this.control().value);
    this.cancel();
    if (term.length < AUTOCOMPLETE_MIN_CHARS) {
      this.reset();
      return;
    }
    this.timer = setTimeout(() => void this.run(term), AUTOCOMPLETE_DEBOUNCE_MS);
  }

  private async run(term: string): Promise<void> {
    const token = ++this.token;
    this.open.set(true);
    this.state.set('loading');
    try {
      const found = await this.search()(term);
      if (token !== this.token) return;
      this.options.set(found);
      this.active.set(found.length > 0 ? 0 : -1);
      this.state.set('done');
    } catch {
      if (token !== this.token) return;
      this.options.set([]);
      this.active.set(-1);
      this.state.set('error');
    }
  }

  protected onKeydown(event: KeyboardEvent): void {
    const count = this.options().length;
    if (event.key === 'ArrowDown' && this.open() && count > 0) {
      event.preventDefault();
      this.active.update((index) => (index + 1) % count);
    } else if (event.key === 'ArrowUp' && this.open() && count > 0) {
      event.preventDefault();
      this.active.update((index) => (index <= 0 ? count - 1 : index - 1));
    } else if (event.key === 'Enter' && this.expanded() && this.active() >= 0) {
      event.preventDefault();
      this.choose(this.active());
    } else if (event.key === 'Escape' && this.open()) {
      event.preventDefault();
      event.stopPropagation();
      this.close();
    }
  }

  protected choose(index: number): void {
    const option = this.options()[index];
    if (!option) return;
    this.control().setValue(option.label);
    this.control().markAsDirty();
    this.selected.emit(option.value);
    this.close();
  }

  /** Closes the list; the typed text stays as it is (free text). */
  close(): void {
    this.cancel();
    this.reset();
  }

  private reset(): void {
    this.token++;
    this.open.set(false);
    this.options.set([]);
    this.active.set(-1);
    this.state.set('idle');
  }

  private cancel(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
