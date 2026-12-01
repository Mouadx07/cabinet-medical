import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { fr } from '../../i18n/fr';
import { query } from '../../testing/dom';
import { StatusOption } from './status-control';
import { StatusStepper } from './status-stepper';

const STEPS: StatusOption[] = [
  { value: 'draft', label: 'Brouillon' },
  { value: 'issued', label: 'Émise' },
  { value: 'paid', label: 'Payée' },
];

@Component({
  imports: [StatusStepper],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-status-stepper
      label="Statut de la facture"
      [steps]="steps"
      [value]="value()"
      [allowed]="allowed()"
      (statusChange)="changes.push($event)"
    />
  `,
})
class HostPage {
  readonly steps = STEPS;
  readonly value = signal('issued');
  readonly allowed = signal<readonly string[]>(['paid']);
  readonly changes: string[] = [];
}

describe('StatusStepper (cahier §9.3, D-42)', () => {
  let fixture: ComponentFixture<HostPage>;

  beforeEach(() => {
    fixture = TestBed.createComponent(HostPage);
    fixture.detectChanges();
  });

  function el(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function step(value: string): HTMLElement {
    return query(el(), `[data-testid="step"][data-value="${value}"]`);
  }

  it('test_s9_3_stepper_marks_current_step_and_offers_allowed_transitions', () => {
    expect(query(el(), 'ol').getAttribute('aria-label')).toBe('Statut de la facture');
    expect(step('issued').querySelector('[aria-current="step"]')?.textContent).toContain('Émise');
    expect(step('draft').textContent).toContain(fr.formView.done);
    expect(step('draft').querySelector('button')).toBeNull();
    const action = query<HTMLButtonElement>(step('paid'), '[data-testid="step-action"]');
    expect(action.getAttribute('aria-label')).toBe(fr.formView.goTo('Payée'));
    expect(el().querySelectorAll('[data-testid="step-action"]')).toHaveLength(1);
  });

  it('test_s9_3_stepper_emits_the_allowed_transition', () => {
    query(step('paid'), '[data-testid="step-action"]').click();
    expect(fixture.componentInstance.changes).toEqual(['paid']);
  });

  it('test_s9_3_stepper_without_allowed_transitions_is_read_only', () => {
    fixture.componentInstance.allowed.set([]);
    fixture.detectChanges();
    expect(el().querySelectorAll('button')).toHaveLength(0);
  });
});
