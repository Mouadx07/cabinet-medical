import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';

/**
 * Routes of the "audit" app (T-44), lazy-loaded from /apps/audit behind the app guard
 * (`audit.view`: Responsable and Administrateur, read only, §3.2). The API refuses the others.
 */
export default [
  {
    path: '',
    title: appLabel('audit'),
    loadComponent: () => import('./audit-log.page').then((m) => m.AuditLogPage),
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
