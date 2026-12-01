import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, Validators } from '@angular/forms';

import { query } from '../../testing/dom';
import { fr } from '../../i18n/fr';
import { controlError, describedBy } from '../forms/form-field';
import { ModalDialog } from './modal-dialog';

@Component({
  selector: 'mc-test-host',
  imports: [ModalDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-modal-dialog
      [open]="open()"
      heading="Supprimer le rendez-vous de M. Amrani"
      [dismissible]="dismissible()"
      (dismissed)="dismissals = dismissals + 1"
    >
      <p body>Corps</p>
      <button type="button">Confirmer</button>
    </mc-modal-dialog>
  `,
})
class Host {
  readonly open = signal(true);
  readonly dismissible = signal(false);
  dismissals = 0;
}

describe('ModalDialog (§9.4)', () => {
  async function render(dismissible: boolean) {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.dismissible.set(dismissible);
    await fixture.whenStable();
    return { fixture, element: fixture.nativeElement as HTMLElement };
  }

  it('test_enf19_dialog_is_modal_and_named_by_its_heading', async () => {
    const { element } = await render(false);
    const dialog = query(element, '[role="dialog"]');
    const heading = element.querySelector(`#${dialog.getAttribute('aria-labelledby')}`);

    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(heading?.textContent).toContain('M. Amrani');
    expect(element.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(element.querySelector('mc-modal-dialog')?.hasAttribute('role')).toBe(false);
  });

  it('test_enf19_escape_closes_only_a_dismissible_dialog', async () => {
    const locked = await render(false);
    query(locked.element, '[role="dialog"]').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape' }),
    );
    expect(locked.fixture.componentInstance.dismissals).toBe(0);

    const open = await render(true);
    query(open.element, '[role="dialog"]').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape' }),
    );
    expect(open.fixture.componentInstance.dismissals).toBe(1);
  });

  it('test_enf19_closed_dialog_renders_nothing', async () => {
    const { fixture, element } = await render(false);
    fixture.componentInstance.open.set(false);
    await fixture.whenStable();

    expect(element.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe('form field helpers (§9.4)', () => {
  it('test_enf19_errors_show_only_once_the_field_was_left', () => {
    const control = new FormControl('', [Validators.required]);
    expect(controlError(control)).toBeNull();

    control.markAsTouched();
    expect(controlError(control)).toBe(fr.validation.required);
  });

  it('test_enf19_server_error_wins_over_local_ones', () => {
    const control = new FormControl('x', [Validators.minLength(12)]);
    control.markAsTouched();
    expect(controlError(control)).toBe(fr.validation.minLength(12));

    control.setErrors({ server: 'Ce mot de passe est trop courant.' });
    expect(controlError(control)).toBe('Ce mot de passe est trop courant.');

    control.setErrors({ pattern: true });
    expect(controlError(control)).toBe(fr.validation.invalid);
  });

  it('test_enf19_described_by_links_hint_and_error', () => {
    expect(describedBy('f', false, null)).toBeNull();
    expect(describedBy('f', true, null)).toBe('f-hint');
    expect(describedBy('f', true, 'Erreur')).toBe('f-hint f-error');
  });
});
