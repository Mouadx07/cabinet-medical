import { HttpInterceptorFn } from '@angular/common/http';

import { KEEP_ALIVE } from './http-context';

/**
 * Browsers refuse a keepalive request whose body is over 64 KiB: above this size the
 * request is sent normally (it still leaves, it just may not survive the tab closing).
 */
export const KEEPALIVE_MAX_BYTES = 60 * 1024;

function bodySize(body: unknown): number {
  if (body === null || body === undefined) return 0;
  const json = typeof body === 'string' ? body : JSON.stringify(body);
  return new TextEncoder().encode(json).length;
}

/**
 * Requests tagged `keepAlive()` (EF-36: last autosave when the tab is hidden or closed) are
 * sent with fetch `keepalive`, so they complete after the page is gone. Placed last, after
 * the auth interceptor: the in-memory bearer token is already on the request.
 */
export const keepaliveInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.context.get(KEEP_ALIVE) || bodySize(req.body) > KEEPALIVE_MAX_BYTES) {
    return next(req);
  }
  return next(req.clone({ keepalive: true }));
};
