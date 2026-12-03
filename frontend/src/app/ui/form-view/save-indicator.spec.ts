import { ComponentFixture, TestBed } from '@angular/core/testing';

import { fr } from '../../i18n/fr';
import { query } from '../../testing/dom';
import { SaveIndicator } from './save-indicator';

const text = fr.saveIndicator;

describe('SaveIndicator (EF-36)', () => {
  let fixture: ComponentFixture<SaveIndicator>;
  let root: HTMLElement;

  async function render(inputs: Record<string, unknown>): Promise<void> {
    fixture = TestBed.createComponent(SaveIndicator);
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    root = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function indicator(): HTMLElement {
    return query(root, '[data-testid="save-indicator"]');
  }

  it('test_ef36_shows_saved_at_hh_mm', async () => {
    await render({ status: 'saved', savedAt: '10:51' });
    expect(indicator().textContent).toContain(text.savedAt('10:51'));
    expect(indicator().getAttribute('aria-live')).toBe('polite');
  });

  it('test_ef36_custom_sentence_of_a_draft', async () => {
    await render({
      status: 'saved',
      savedAt: '10:51',
      savedLabel: (time: string) => `Brouillon enregistré à ${time}`,
    });
    expect(indicator().textContent).toContain('Brouillon enregistré à 10:51');
  });

  it('test_ef36_unsaved_changes_win_over_the_last_save', async () => {
    await render({ status: 'saved', savedAt: '10:51', dirty: true });
    expect(indicator().textContent).toContain(text.dirty);
  });

  it('test_ef36_saving_state', async () => {
    await render({ status: 'saving', dirty: true });
    expect(indicator().textContent).toContain(text.saving);
  });

  it('test_ef36_failed_save_offers_retry', async () => {
    await render({ status: 'error', dirty: true });
    expect(indicator().textContent).toContain(text.failed);
    let retried = 0;
    fixture.componentInstance.retry.subscribe(() => (retried += 1));
    query<HTMLButtonElement>(root, '[data-testid="save-retry"]').click();
    expect(retried).toBe(1);
  });

  it('test_ef36_nothing_shown_before_the_first_save', async () => {
    await render({ status: 'idle' });
    expect(indicator().textContent?.trim()).toBe('');
    expect(root.querySelector('[data-testid="save-retry"]')).toBeNull();
  });
});
