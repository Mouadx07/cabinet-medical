import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { AppPlaceholderPage } from '../../shell/app-placeholder/app-placeholder.page';

/** Routes of the "consultations" app, lazy-loaded from /apps/consultations. Screens are added by their own tasks. */
export default [
  {
    path: '',
    component: AppPlaceholderPage,
    title: appLabel('consultations'),
    data: { appId: 'consultations' },
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
