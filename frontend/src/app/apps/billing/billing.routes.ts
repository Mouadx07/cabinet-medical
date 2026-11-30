import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { AppPlaceholderPage } from '../../shell/app-placeholder/app-placeholder.page';

/** Routes of the "billing" app, lazy-loaded from /apps/billing. Screens are added by their own tasks. */
export default [
  {
    path: '',
    component: AppPlaceholderPage,
    title: appLabel('billing'),
    data: { appId: 'billing' },
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
