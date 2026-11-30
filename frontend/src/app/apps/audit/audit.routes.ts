import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { AppPlaceholderPage } from '../../shell/app-placeholder/app-placeholder.page';

/** Routes of the "audit" app, lazy-loaded from /apps/audit. Screens are added by their own tasks. */
export default [
  { path: '', component: AppPlaceholderPage, title: appLabel('audit'), data: { appId: 'audit' } },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
