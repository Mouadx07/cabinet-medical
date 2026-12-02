import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { AppPlaceholderPage } from '../../shell/app-placeholder/app-placeholder.page';

/**
 * Routes of the "consultations" app, lazy-loaded from /apps/consultations. Screens are added
 * by their own tasks. `nouvelle?rendez-vous=<id>` is where « Appeler » in the waiting room
 * leads a doctor (EF-31, T-28): T-30 creates the consultation, T-32 builds the workspace.
 */
export default [
  {
    path: '',
    component: AppPlaceholderPage,
    title: appLabel('consultations'),
    data: { appId: 'consultations' },
  },
  {
    path: 'nouvelle',
    component: AppPlaceholderPage,
    title: appLabel('consultations'),
    data: { appId: 'consultations' },
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
