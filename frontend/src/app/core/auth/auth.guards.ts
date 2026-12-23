import { inject } from '@angular/core';
import { CanActivateFn, CanMatchFn, Router, UrlTree } from '@angular/router';

import { canOpenApp } from '../apps/app-registry';
import { AppId } from '../../i18n/fr';
import { AuthService, CHANGE_PASSWORD_URL, LOGIN_URL } from './auth.service';

/**
 * EF-07: no session → login page. D-19: password change forced → change page.
 * Returns null when the user may go on. (Everything is injected before the first
 * `await`: the injection context does not survive it.)
 */
async function sessionRedirect(auth: AuthService, router: Router): Promise<UrlTree | null> {
  await auth.whenReady();
  if (auth.status() !== 'authenticated') {
    return router.parseUrl(LOGIN_URL);
  }
  if (auth.user()?.must_change_password) {
    return router.parseUrl(CHANGE_PASSWORD_URL);
  }
  return null;
}

/** Any authenticated user whose password is not to be changed first. */
export const authGuard: CanActivateFn = async () =>
  (await sessionRedirect(inject(AuthService), inject(Router))) ?? true;

/** Only the roles of the §3.2 matrix may open the app; the chunk is not even loaded. */
export function appGuard(appId: AppId): CanMatchFn {
  return async () => {
    const auth = inject(AuthService);
    const router = inject(Router);
    const redirect = await sessionRedirect(auth, router);
    if (redirect) {
      return redirect;
    }
    return canOpenApp(auth.user()?.roles, appId) || router.parseUrl('/403');
  };
}

/** The change-password page: authenticated, forced change or not. */
export const signedInGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  return auth.status() === 'authenticated' || router.parseUrl(LOGIN_URL);
};

/** The login page: an authenticated user goes straight to the launcher (D-01). */
export const guestGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  return auth.status() !== 'authenticated' || router.parseUrl('/');
};
