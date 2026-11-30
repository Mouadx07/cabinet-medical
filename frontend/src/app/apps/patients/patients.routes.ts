import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { AppPlaceholderPage } from '../../shell/app-placeholder/app-placeholder.page';

/** Routes of the "patients" app, lazy-loaded from /apps/patients. Screens are added by their own tasks. */
export default [
  {
    path: '',
    component: AppPlaceholderPage,
    title: appLabel('patients'),
    data: { appId: 'patients' },
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
