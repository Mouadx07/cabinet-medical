import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { query } from '../../testing/dom';
import { Notebook, NotebookPage, revealElement } from './notebook';

@Component({
  imports: [Notebook, NotebookPage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-notebook label="Dossier du patient" (selectedChange)="changes.push($event)">
      <mc-notebook-page pageId="dossier" label="Dossier médical">A</mc-notebook-page>
      <mc-notebook-page pageId="consultations" label="Consultations">B</mc-notebook-page>
      <mc-notebook-page pageId="documents" label="Documents">
        <span data-testid="deep">C</span>
      </mc-notebook-page>
    </mc-notebook>
  `,
})
class HostPage {
  readonly changes: string[] = [];
}

describe('Notebook (cahier §9.3 onglets)', () => {
  let fixture: ComponentFixture<HostPage>;

  beforeEach(() => {
    fixture = TestBed.createComponent(HostPage);
    fixture.detectChanges();
    document.body.appendChild(fixture.nativeElement as HTMLElement);
  });

  afterEach(() => (fixture.nativeElement as HTMLElement).remove());

  function el(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function tabs(): HTMLElement[] {
    return [...el().querySelectorAll<HTMLElement>('[role="tab"]')];
  }

  function visiblePanels(): string[] {
    return [...el().querySelectorAll<HTMLElement>('[role="tabpanel"]')]
      .filter((panel) => !panel.hidden)
      .map((panel) => panel.textContent?.trim() ?? '');
  }

  function press(tab: HTMLElement, key: string): void {
    tab.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    fixture.detectChanges();
  }

  it('test_s9_3_tabs_are_wired_for_screen_readers', () => {
    expect(query(el(), '[role="tablist"]').getAttribute('aria-label')).toBe('Dossier du patient');
    const [first] = tabs();
    expect(first.getAttribute('aria-selected')).toBe('true');
    const panel = query(el(), `#${first.getAttribute('aria-controls') ?? ''}`);
    expect(panel.getAttribute('aria-labelledby')).toBe(first.id);
    expect(tabs().map((tab) => tab.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
    expect(visiblePanels()).toEqual(['A']);
  });

  it('test_s9_3_click_shows_its_page', () => {
    tabs()[1].click();
    fixture.detectChanges();
    expect(visiblePanels()).toEqual(['B']);
    expect(fixture.componentInstance.changes).toEqual(['consultations']);
  });

  it('test_s9_3_arrow_home_end_keys_move_between_tabs', () => {
    tabs()[0].focus();
    press(tabs()[0], 'ArrowRight');
    expect(document.activeElement).toBe(tabs()[1]);
    expect(visiblePanels()).toEqual(['B']);
    press(tabs()[1], 'End');
    expect(document.activeElement).toBe(tabs()[2]);
    press(tabs()[2], 'ArrowRight');
    expect(document.activeElement).toBe(tabs()[0]);
    press(tabs()[0], 'ArrowLeft');
    expect(visiblePanels()).toEqual(['C']);
    press(tabs()[2], 'Home');
    expect(visiblePanels()).toEqual(['A']);
  });

  it('test_s9_4_reveal_opens_the_page_holding_a_field', () => {
    revealElement(query(el(), '[data-testid="deep"]'));
    fixture.detectChanges();
    expect(visiblePanels()).toEqual(['C']);
  });
});
