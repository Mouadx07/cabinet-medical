import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { query } from '../../testing/dom';
import { StatusControl, StatusOption } from './status-control';

const OPTIONS: StatusOption[] = [
  { value: 'active', label: 'Actif' },
  { value: 'follow', label: 'À suivre' },
  { value: 'archived', label: 'Archivé' },
];

@Component({
  imports: [StatusControl],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-status-control
      label="Statut du patient"
      [options]="options"
      [value]="value()"
      [allowed]="allowed()"
      [pending]="pending()"
      (statusChange)="changes.push($event)"
    />
  `,
})
class HostPage {
  readonly options = OPTIONS;
  readonly value = signal('active');
  readonly allowed = signal<readonly string[]>(['follow']);
  readonly pending = signal(false);
  readonly changes: string[] = [];
}

describe('StatusControl (cahier §9.3, D-42)', () => {
  let fixture: ComponentFixture<HostPage>;

  beforeEach(() => {
    fixture = TestBed.createComponent(HostPage);
    fixture.detectChanges();
    document.body.appendChild(fixture.nativeElement as HTMLElement);
  });

  afterEach(() => (fixture.nativeElement as HTMLElement).remove());

  function radio(value: string): HTMLButtonElement {
    return query<HTMLButtonElement>(
      fixture.nativeElement as HTMLElement,
      `[data-value="${value}"]`,
    );
  }

  it('test_s9_3_status_control_only_allowed_transitions_enabled', () => {
    const group = query(fixture.nativeElement as HTMLElement, '[role="radiogroup"]');
    expect(group.getAttribute('aria-label')).toBe('Statut du patient');
    expect(radio('active').getAttribute('aria-checked')).toBe('true');
    expect(radio('follow').disabled).toBe(false);
    expect(radio('archived').disabled).toBe(true);
    radio('archived').click();
    expect(fixture.componentInstance.changes).toEqual([]);
  });

  it('test_s9_3_status_control_emits_the_chosen_state', () => {
    radio('active').click();
    radio('follow').click();
    expect(fixture.componentInstance.changes).toEqual(['follow']);
  });

  it('test_s9_3_status_control_pending_disables_every_state', () => {
    fixture.componentInstance.pending.set(true);
    fixture.detectChanges();
    expect(radio('follow').disabled).toBe(true);
    expect(radio('active').disabled).toBe(true);
  });

  it('test_s9_3_status_control_arrow_keys_skip_disabled_states', () => {
    expect(radio('active').tabIndex).toBe(0);
    expect(radio('follow').tabIndex).toBe(-1);
    radio('active').focus();
    radio('active').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(document.activeElement).toBe(radio('follow'));
    radio('follow').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(document.activeElement).toBe(radio('active'));
  });
});
