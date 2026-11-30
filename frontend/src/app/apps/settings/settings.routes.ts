import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { AppPlaceholderPage } from '../../shell/app-placeholder/app-placeholder.page';

/** Routes of the "settings" app, lazy-loaded from /apps/settings. Screens are added by their own tasks. */
export default [
  {
    path: '',
    component: AppPlaceholderPage,
    title: appLabel('settings'),
    data: { appId: 'settings' },
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
