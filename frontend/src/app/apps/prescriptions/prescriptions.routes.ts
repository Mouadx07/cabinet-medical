import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { AppPlaceholderPage } from '../../shell/app-placeholder/app-placeholder.page';

/** Routes of the "prescriptions" app, lazy-loaded from /apps/prescriptions. Screens are added by their own tasks. */
export default [
  {
    path: '',
    component: AppPlaceholderPage,
    title: appLabel('prescriptions'),
    data: { appId: 'prescriptions' },
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
