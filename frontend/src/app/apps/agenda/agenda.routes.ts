import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { AppPlaceholderPage } from '../../shell/app-placeholder/app-placeholder.page';

/** Routes of the "agenda" app, lazy-loaded from /apps/agenda. Screens are added by their own tasks. */
export default [
  { path: '', component: AppPlaceholderPage, title: appLabel('agenda'), data: { appId: 'agenda' } },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
