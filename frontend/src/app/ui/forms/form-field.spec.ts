import { FormControl, Validators } from '@angular/forms';

import { SERVER_ERROR_KEY } from '../../core/forms/apply-server-errors';
import { fr } from '../../i18n/fr';
import { controlError } from './form-field';

function touched(control: FormControl): FormControl {
  control.markAsTouched();
  return control;
}

describe('controlError (cahier §9.4)', () => {
  it('test_s9_4_untouched_control_shows_no_error', () => {
    expect(controlError(new FormControl('', Validators.required))).toBeNull();
  });

  it('test_s9_4_required_message', () => {
    expect(controlError(touched(new FormControl('', Validators.required)))).toBe(
      fr.validation.required,
    );
  });

  it('test_s9_4_validator_message_is_shown_as_is', () => {
    const control = touched(new FormControl('x', () => ({ cin: 'CIN invalide.' })));
    expect(controlError(control)).toBe('CIN invalide.');
  });

  it('test_s9_4_server_message_wins', () => {
    const control = touched(new FormControl('x', () => ({ cin: 'CIN invalide.' })));
    control.setErrors({ cin: 'CIN invalide.', [SERVER_ERROR_KEY]: 'CIN déjà enregistrée.' });
    expect(controlError(control)).toBe('CIN déjà enregistrée.');
  });

  it('test_s9_4_unknown_error_falls_back_to_generic_message', () => {
    const control = touched(new FormControl('x', () => ({ pattern: true })));
    expect(controlError(control)).toBe(fr.validation.invalid);
  });
});
