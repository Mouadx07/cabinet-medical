import { HttpInterceptorFn } from '@angular/common/http';

import { isApiRequest } from './api-url';

export const REQUEST_ID_HEADER = 'X-Request-ID';

/**
 * RFC 4122 v4 id. `crypto.randomUUID()` exists only in a secure context (HTTPS behind
 * nginx, or localhost); elsewhere (plain HTTP on a LAN IP) we build the same format from
 * `crypto.getRandomValues()`, which is always available, so API calls never fail on this.
 */
export function newRequestId(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Tags each API request with a unique id so the front and the server logs can be
 * correlated (ENF-23; the backend middleware arrives in T-11).
 */
export const requestIdInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isApiRequest(req.url) || req.headers.has(REQUEST_ID_HEADER)) {
    return next(req);
  }
  return next(req.clone({ setHeaders: { [REQUEST_ID_HEADER]: newRequestId() } }));
};
