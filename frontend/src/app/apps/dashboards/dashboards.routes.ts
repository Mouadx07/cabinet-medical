import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { AppPlaceholderPage } from '../../shell/app-placeholder/app-placeholder.page';

/** Routes of the "dashboards" app, lazy-loaded from /apps/dashboards. Screens are added by their own tasks. */
export default [
  {
    path: '',
    component: AppPlaceholderPage,
    title: appLabel('dashboards'),
    data: { appId: 'dashboards' },
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
