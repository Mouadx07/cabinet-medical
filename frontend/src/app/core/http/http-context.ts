import { HttpContext, HttpContextToken } from '@angular/common/http';

/**
 * Set on a request whose errors the caller renders itself (typically a form showing
 * field errors inline): the error interceptor then shows no toast. The error is still
 * mapped to an ApiError and rethrown.
 */
export const SILENT_ERRORS = new HttpContextToken<boolean>(() => false);

export function silentErrors(context: HttpContext = new HttpContext()): HttpContext {
  return context.set(SILENT_ERRORS, true);
}
