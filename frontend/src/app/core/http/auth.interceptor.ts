import { HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, from, switchMap, throwError } from 'rxjs';

import { AuthService, CHANGE_PASSWORD_URL } from '../auth/auth.service';
import { asApiError } from './api-error';
import { isApiRequest } from './api-url';

/** D-20: required by the cookie endpoints; sent on every API call for simplicity. */
export const CSRF_HEADER = 'X-Requested-With';
export const CSRF_HEADER_VALUE = 'MediCAB';

/** Endpoints that never trigger a refresh on 401 (they are the session itself). */
const SESSION_ENDPOINTS = new Set([
  '/api/auth/login',
  '/api/auth/refresh',
  '/api/auth/logout',
  '/api/auth/password-reset',
  '/api/auth/password-reset/confirm',
]);

function pathOf(url: string): string {
  return new URL(url, window.location.origin).pathname;
}

/**
 * On our own API requests only (never another origin — ENF-01):
 * - adds `Authorization: Bearer <access token>` and the D-20 header;
 * - on 401, refreshes once (shared by concurrent requests and tabs — D-18) and retries
 *   once; if the session is over, the request waits for the re-login modal (§9.4) and is
 *   retried after it, or fails if the user leaves (EF-07);
 * - on 403 `password_change_required`, sends the user to the change page (D-19).
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isApiRequest(req.url)) {
    return next(req);
  }
  const auth = inject(AuthService);
  const router = inject(Router);
  const withHeaders = (request: HttpRequest<unknown>): HttpRequest<unknown> => {
    const token = auth.token();
    const headers: Record<string, string> = { [CSRF_HEADER]: CSRF_HEADER_VALUE };
    if (token && !request.headers.has('Authorization')) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return request.clone({ setHeaders: headers });
  };

  if (SESSION_ENDPOINTS.has(pathOf(req.url))) {
    return next(withHeaders(req));
  }

  return next(withHeaders(req)).pipe(
    catchError((error: unknown) => {
      const apiError = asApiError(error);
      if (apiError.status === 403 && apiError.code === 'password_change_required') {
        auth.requirePasswordChange();
        void router.navigateByUrl(CHANGE_PASSWORD_URL);
        return throwError(() => apiError);
      }
      if (apiError.status !== 401) {
        return throwError(() => error);
      }
      return from(auth.recover()).pipe(
        switchMap((ok) => (ok ? next(withHeaders(req)) : throwError(() => apiError))),
      );
    }),
  );
};
