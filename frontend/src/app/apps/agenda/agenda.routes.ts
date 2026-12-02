import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { unsavedChangesGuard } from '../../ui/form-view/unsaved-changes.guard';

/**
 * Routes of the "agenda" app (T-27), lazy-loaded from /apps/agenda behind the app guard
 * (Médecin, Secrétaire; Responsable read only: `agenda.view`, §3.2). A booking form being
 * typed asks before the page is left (§9.4).
 */
export default [
  {
    path: '',
    title: appLabel('agenda'),
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () => import('./agenda.page').then((m) => m.AgendaPage),
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
