import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EnvironmentProviders, Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MessageService } from 'primeng/api';

import { Home, Me, Notifications, RoleEnum } from '../../core/api/models';
import { AUTH_SYNC } from '../../core/auth/auth-sync';
import { AuthService } from '../../core/auth/auth.service';
import { BrowserLocation } from '../../core/auth/browser-location';
import {
  FakeAuthSyncHub,
  FakeBrowserLocation,
  sessionFor,
} from '../../core/auth/testing/auth-fakes';
import { authInterceptor } from '../../core/http/auth.interceptor';
import { errorInterceptor } from '../../core/http/error.interceptor';

export const HOME_URL = '/api/home';
export const NOTIFICATIONS_URL = '/api/notifications';
export const NO_NOTIFICATIONS: Notifications = { items: [], total: 0 };
export const NO_CARDS: Home = { cards: [] };

/** Providers of the shell tests: HTTP through the real interceptors, fake tabs and location. */
export function shellProviders(): (Provider | EnvironmentProviders)[] {
  return [
    provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
    provideHttpClientTesting(),
    MessageService,
    { provide: AUTH_SYNC, useValue: new FakeAuthSyncHub().tab() },
    { provide: BrowserLocation, useClass: FakeBrowserLocation },
  ];
}

/** Opens a session for `role` (or several, D-69) through the real login call. */
export async function signIn(
  role: RoleEnum | readonly RoleEnum[],
  user: Partial<Me> = {},
): Promise<AuthService> {
  const auth = TestBed.inject(AuthService);
  const backend = TestBed.inject(HttpTestingController);
  const done = auth.login('compte@medicab.test', 'motdepasse-de-test');
  backend.expectOne('/api/auth/login').flush(sessionFor(role, user));
  await done;
  return auth;
}

/** Answers every pending bell poll. */
export function flushNotifications(body: Notifications = NO_NOTIFICATIONS): number {
  const requests = TestBed.inject(HttpTestingController).match(NOTIFICATIONS_URL);
  requests.forEach((request) => request.flush(body));
  return requests.length;
}
