import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

/** RG-03 minimum length, checked again (with the rest of the policy) by the API. */
export const PASSWORD_MIN_LENGTH = 12;

/**
 * Group validator: the confirmation must equal the new password. The error is put on the
 * confirmation control so it shows under that field.
 */
export function passwordsMatch(passwordKey: string, confirmKey: string): ValidatorFn {
  return (group: AbstractControl): ValidationErrors | null => {
    const confirm = group.get(confirmKey);
    if (!confirm) return null;
    const mismatch = confirm.value !== '' && confirm.value !== group.get(passwordKey)?.value;
    const { mismatch: _previous, ...others } = confirm.errors ?? {};
    if (mismatch) {
      confirm.setErrors({ ...others, mismatch: true });
    } else if (_previous) {
      confirm.setErrors(Object.keys(others).length > 0 ? others : null);
    }
    return null;
  };
}
