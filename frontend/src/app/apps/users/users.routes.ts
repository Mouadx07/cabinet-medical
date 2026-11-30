import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { AppPlaceholderPage } from '../../shell/app-placeholder/app-placeholder.page';

/** Routes of the "users" app, lazy-loaded from /apps/users. Screens are added by their own tasks. */
export default [
  { path: '', component: AppPlaceholderPage, title: appLabel('users'), data: { appId: 'users' } },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
