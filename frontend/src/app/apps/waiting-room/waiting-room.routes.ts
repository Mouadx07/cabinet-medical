import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { AppPlaceholderPage } from '../../shell/app-placeholder/app-placeholder.page';

/** Routes of the "waiting-room" app, lazy-loaded from /apps/waiting-room. Screens are added by their own tasks. */
export default [
  {
    path: '',
    component: AppPlaceholderPage,
    title: appLabel('waiting-room'),
    data: { appId: 'waiting-room' },
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
