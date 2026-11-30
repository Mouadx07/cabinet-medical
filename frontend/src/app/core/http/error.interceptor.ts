import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';

import { NotificationService } from '../notifications/notification.service';
import { toApiError } from './api-error';
import { SILENT_ERRORS } from './http-context';

/**
 * Maps every HTTP failure to an ApiError `{code, message, fields}` (the coding conventions §5) and
 * shows its French message in a toast — never a technical trace (ENF-10).
 * No toast for 401 (the session flow of T-12 handles it) nor for requests marked
 * with SILENT_ERRORS (the caller renders the error itself).
 */
export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const notifications = inject(NotificationService);
  return next(req).pipe(
    catchError((error: unknown) => {
      if (!(error instanceof HttpErrorResponse)) {
        return throwError(() => error);
      }
      const apiError = toApiError(error);
      if (apiError.status !== 401 && !req.context.get(SILENT_ERRORS)) {
        notifications.error(apiError.message);
      }
      return throwError(() => apiError);
    }),
  );
};
