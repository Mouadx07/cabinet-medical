import { inject } from '@angular/core';
import { CanMatchFn, Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { AuthService } from '../../core/auth/auth.service';
import { hasRole } from '../../core/auth/roles';
import { fr } from '../../i18n/fr';

/** The Administrateur's dashboard is the system health (EF-56, D-02). */
export const isAdmin: CanMatchFn = () => hasRole(inject(AuthService).user()?.roles, 'ADMIN');

/**
 * Routes of the "dashboards" app (T-43), lazy-loaded from /apps/dashboards behind the app
 * guard (§3.2: every role). One dashboard per role at the same address: the system health
 * for the Administrateur, the activity dashboard of the role for the others (US-12).
 */
export default [
  {
    path: '',
    canMatch: [isAdmin],
    title: `${fr.pages.dashboards.health.title} · ${appLabel('dashboards')}`,
    loadComponent: () => import('./system-health.page').then((m) => m.SystemHealthPage),
  },
  {
    path: '',
    title: appLabel('dashboards'),
    loadComponent: () => import('./activity-dashboard.page').then((m) => m.ActivityDashboardPage),
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
