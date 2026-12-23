import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';

import { query } from '../../testing/dom';
import { CheckboxGroup, CheckboxOption } from './checkbox-group';

const REASON = '« Fermé » reste seul.';

@Component({
  imports: [CheckboxGroup, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.escape)': 'escapes = escapes + 1' },
  template: `
    <mc-checkbox-group
      groupId="slots"
      label="Créneaux"
      hint="Un ou plusieurs"
      [error]="error()"
      [options]="options"
      [blockedReason]="blocked"
      [formControl]="control"
    />
  `,
})
class Host {
  readonly error = signal<string | null>(null);
  escapes = 0;
  readonly control = new FormControl<string[]>([], { nonNullable: true });
  readonly options: readonly CheckboxOption[] = [
    { value: 'am', label: 'Matin' },
    { value: 'pm', label: 'Après-midi' },
    { value: 'closed', label: 'Fermé' },
  ];
  readonly blocked = (value: string, selected: readonly string[]): string | null =>
    selected.length > 0 && [...selected, value].includes('closed') ? REASON : null;
}

describe('CheckboxGroup (kit, D-69, WCAG 1.3.1 / 1.4.13)', () => {
  let fixture: ComponentFixture<Host>;
  let root: HTMLElement;

  beforeEach(() => {
    fixture = TestBed.createComponent(Host);
    root = fixture.nativeElement as HTMLElement;
    document.body.append(root);
    fixture.detectChanges();
  });

  afterEach(() => root.remove());

  const box = (value: string) => query<HTMLInputElement>(root, `#slots-${value}`);
  const toggle = (value: string) => {
    box(value).click();
    fixture.detectChanges();
  };

  it('test_enf13_named_group_with_labels_hint_and_error', () => {
    fixture.componentInstance.error.set('Champ requis');
    fixture.detectChanges();

    expect(query(root, 'legend').textContent).toBe('Créneaux');
    expect(box('am').labels?.[0].textContent?.trim()).toBe('Matin');
    expect(query(root, 'fieldset').getAttribute('aria-describedby')).toBe('slots-hint slots-error');
    expect(query(root, '#slots-error').textContent?.trim()).toBe('Champ requis');
    expect(box('am').getAttribute('aria-invalid')).toBe('true');
  });

  it('test_d69_value_follows_the_order_of_the_options', () => {
    toggle('pm');
    toggle('am');
    expect(fixture.componentInstance.control.value).toEqual(['am', 'pm']);
    toggle('pm');
    expect(fixture.componentInstance.control.value).toEqual(['am']);
  });

  it('test_d69_control_writes_and_disables_the_boxes', () => {
    fixture.componentInstance.control.setValue(['pm']);
    fixture.componentInstance.control.disable();
    fixture.detectChanges();
    expect(box('pm').checked).toBe(true);
    expect(box('am').disabled).toBe(true);
  });

  it('test_d69_blocked_option_stays_unticked_and_says_why_on_hover_and_focus', () => {
    toggle('am');
    const closed = box('closed');
    expect(closed.disabled).toBe(false); // focusable, so that the reason can be read
    expect(closed.getAttribute('aria-disabled')).toBe('true');
    expect(closed.getAttribute('aria-describedby')).toBe('slots-closed-blocked');
    toggle('closed');
    expect(closed.checked).toBe(false);
    expect(fixture.componentInstance.control.value).toEqual(['am']);

    const tip = query(root, '#slots-closed-blocked');
    expect(tip.getAttribute('role')).toBe('tooltip');
    expect(tip.textContent?.trim()).toBe(REASON);
    expect(tip.hidden).toBe(true);
    closed.focus();
    fixture.detectChanges();
    expect(tip.hidden).toBe(false);
    closed.blur();
    fixture.detectChanges();
    expect(tip.hidden).toBe(true);

    const row = query(root, 'div:has(> label > #slots-closed)');
    row.getBoundingClientRect = () => new DOMRect(20, 100, 120, 32);
    row.dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(tip.hidden).toBe(false);
    // Beside the option, never over the next one (it would take its clicks).
    expect([tip.style.top, tip.style.left]).toEqual(['100px', '140px']);
    row.dispatchEvent(new MouseEvent('mouseleave'));
    fixture.detectChanges();
    expect(tip.hidden).toBe(true);
  });

  it('test_d69_escape_closes_the_tooltip_before_the_dialog_around', () => {
    toggle('am');
    const closed = box('closed');
    closed.focus();
    fixture.detectChanges();
    const escape = () => {
      closed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
    };
    escape();
    expect(query(root, '#slots-closed-blocked').hidden).toBe(true);
    expect(fixture.componentInstance.escapes).toBe(0);
    escape();
    expect(fixture.componentInstance.escapes).toBe(1);
  });
});
