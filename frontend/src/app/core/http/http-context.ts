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

/**
 * Set on a request that must outlive the page (the last autosave of a draft when the tab is
 * hidden or closed, EF-36): `keepaliveInterceptor` sends it with fetch `keepalive`.
 */
export const KEEP_ALIVE = new HttpContextToken<boolean>(() => false);

export function keepAlive(context: HttpContext = new HttpContext()): HttpContext {
  return context.set(KEEP_ALIVE, true);
}
