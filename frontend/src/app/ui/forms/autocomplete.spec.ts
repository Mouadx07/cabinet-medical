import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl } from '@angular/forms';

import { fr } from '../../i18n/fr';
import { query } from '../../testing/dom';
import { AUTOCOMPLETE_DEBOUNCE_MS, Autocomplete, AutocompleteOption } from './autocomplete';

type Search = (term: string) => Promise<readonly AutocompleteOption<string>[]>;

const OPTIONS: readonly AutocompleteOption<string>[] = [
  { id: 'a', label: 'Paracétamol 1 g', hint: 'comprimé', value: 'para' },
  { id: 'b', label: 'Pantoprazole 40 mg', value: 'panto' },
];

describe('Autocomplete (view kit, EF-39)', () => {
  let fixture: ComponentFixture<Autocomplete<string>>;
  let root: HTMLElement;
  let control: FormControl<string>;
  let search: ReturnType<typeof vi.fn<Search>>;
  let selected: string[];
  let typed: string[];

  async function render(answer: Search = () => Promise.resolve(OPTIONS)): Promise<void> {
    vi.useFakeTimers();
    control = new FormControl('', { nonNullable: true });
    search = vi.fn<Search>(answer);
    selected = [];
    typed = [];
    fixture = TestBed.createComponent(Autocomplete<string>);
    fixture.componentRef.setInput('inputId', 'medication');
    fixture.componentRef.setInput('control', control);
    fixture.componentRef.setInput('search', search);
    fixture.componentRef.setInput('listLabel', 'Médicaments');
    fixture.componentInstance.selected.subscribe((value) => selected.push(value));
    fixture.componentInstance.typed.subscribe((value) => typed.push(value));
    root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
  }

  function input(): HTMLInputElement {
    return query<HTMLInputElement>(root, 'input');
  }

  async function type(value: string): Promise<void> {
    input().value = value;
    input().dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  async function wait(ms = AUTOCOMPLETE_DEBOUNCE_MS): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
    fixture.detectChanges();
  }

  function key(name: string): void {
    input().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
    fixture.detectChanges();
  }

  function options(): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>('[data-testid="autocomplete-option"]'));
  }

  afterEach(() => vi.useRealTimers());

  it('test_ef39_is_an_aria_combobox_tied_to_its_listbox', async () => {
    await render();
    const field = input();
    expect(field.getAttribute('role')).toBe('combobox');
    expect(field.id).toBe('medication');
    expect(field.getAttribute('aria-expanded')).toBe('false');
    const list = query(root, '[role="listbox"]');
    expect(field.getAttribute('aria-controls')).toBe(list.id);
  });

  it('test_ef39_waits_250_ms_after_the_last_key_before_searching', async () => {
    await render();
    await type('pa');
    await wait(AUTOCOMPLETE_DEBOUNCE_MS - 50);
    await type('par');
    await wait(AUTOCOMPLETE_DEBOUNCE_MS - 50);
    expect(search).not.toHaveBeenCalled();
    await wait(50);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith('par');
    expect(options()).toHaveLength(2);
    expect(input().getAttribute('aria-expanded')).toBe('true');
  });

  it('test_ef39_does_not_search_under_2_characters', async () => {
    await render();
    await type('p');
    await wait();
    expect(search).not.toHaveBeenCalled();
    expect(input().getAttribute('aria-expanded')).toBe('false');
  });

  it('test_ef39_arrows_and_enter_choose_an_option_escape_closes', async () => {
    await render();
    await type('pa');
    await wait();
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[0].id);
    key('ArrowDown');
    expect(options()[1].getAttribute('aria-selected')).toBe('true');
    key('ArrowDown');
    expect(options()[0].getAttribute('aria-selected')).toBe('true');
    key('ArrowUp');
    key('Enter');
    expect(selected).toEqual(['panto']);
    expect(control.value).toBe('Pantoprazole 40 mg');
    expect(input().getAttribute('aria-expanded')).toBe('false');

    await type('para');
    await wait();
    expect(input().getAttribute('aria-expanded')).toBe('true');
    key('Escape');
    expect(input().getAttribute('aria-expanded')).toBe('false');
  });

  it('test_ef39_pointer_on_an_option_chooses_it', async () => {
    await render();
    await type('pa');
    await wait();
    options()[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(selected).toEqual(['para']);
    expect(control.value).toBe('Paracétamol 1 g');
  });

  it('test_ef39_free_text_is_kept_and_reported_when_nothing_matches', async () => {
    await render(() => Promise.resolve([]));
    await type('Sérum physiologique');
    await wait();
    expect(typed.at(-1)).toBe('Sérum physiologique');
    expect(query(root, '[data-testid="autocomplete-message"]').textContent).toContain(
      fr.autocomplete.noMatch,
    );
    input().dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(control.value).toBe('Sérum physiologique');
    expect(selected).toEqual([]);
  });

  it('test_ef39_answers_to_an_older_term_are_ignored', async () => {
    let release: (value: readonly AutocompleteOption<string>[]) => void = () => undefined;
    const slow = new Promise<readonly AutocompleteOption<string>[]>(
      (resolve) => (release = resolve),
    );
    let calls = 0;
    await render(() => (++calls === 1 ? slow : Promise.resolve([OPTIONS[1]])));
    await type('pa');
    await wait();
    await type('pan');
    await wait();
    release(OPTIONS);
    await wait(0);
    expect(options().map((option) => option.textContent?.trim())).toEqual(['Pantoprazole 40 mg']);
  });

  it('test_ef39_search_error_says_unavailable_and_keeps_the_text', async () => {
    await render(() => Promise.reject(new Error('down')));
    await type('para');
    await wait();
    expect(query(root, '[data-testid="autocomplete-message"]').textContent).toContain(
      fr.autocomplete.unavailable,
    );
    expect(control.value).toBe('para');
  });
});
