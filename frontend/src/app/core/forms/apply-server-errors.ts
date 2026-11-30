import { AbstractControl } from '@angular/forms';

import { ApiError } from '../http/api-error';

export const SERVER_ERROR_KEY = 'server';

/**
 * Puts the API field errors of a 400 onto the matching form controls, as
 * `{server: "message"}`, and marks them touched so they show under the field (cahier §9.4).
 * Field paths may be dotted ("address.city"). Returns the messages that match no control
 * (`non_field_errors`, unknown fields) so the form can show them in a banner.
 *
 * A form that renders errors inline must send its request with `silentErrors()`
 * (core/http/http-context.ts); otherwise the error interceptor also shows a toast and
 * the user sees the error twice.
 */
export function applyServerErrors(form: AbstractControl, error: ApiError): string[] {
  const unmatched: string[] = [];
  for (const [path, messages] of Object.entries(error.fields)) {
    const control = path === 'non_field_errors' ? null : form.get(path);
    if (control && messages.length > 0) {
      control.setErrors({ ...(control.errors ?? {}), [SERVER_ERROR_KEY]: messages.join(' ') });
      control.markAsTouched();
    } else {
      unmatched.push(...messages);
    }
  }
  return unmatched;
}
