import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';

import { AccessTokenStore } from '../auth/access-token.store';
import { isApiRequest } from './api-url';

/**
 * Adds `Authorization: Bearer <access token>` to our own API requests only — never to
 * another origin (ENF-01). Refresh on 401 and cross-tab coordination arrive in T-12.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const token = inject(AccessTokenStore).token();
  if (!token || !isApiRequest(req.url) || req.headers.has('Authorization')) {
    return next(req);
  }
  return next(req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }));
};
