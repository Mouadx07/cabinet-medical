import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { AppPlaceholderPage } from '../../shell/app-placeholder/app-placeholder.page';
import { unsavedChangesGuard } from '../../ui/form-view/unsaved-changes.guard';
import { ConsultationStartPage } from './consultation-start.page';
import { ConsultationWorkspacePage } from './consultation-workspace.page';

/**
 * Routes of the "consultations" app, lazy-loaded from /apps/consultations behind the app
 * guard (doctor only: `consultations.create`, `records.view_clinical`). `nouvelle` starts a
 * consultation (EF-33: `?rendez-vous=<id>` from « Appeler » in the waiting room, or
 * `?patient=<id>` from the record) and replaces itself with the workspace `:id` (T-32).
 * The list of consultations comes with its own task.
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
    component: ConsultationStartPage,
    title: appLabel('consultations'),
  },
  {
    path: ':id',
    component: ConsultationWorkspacePage,
    title: appLabel('consultations'),
    canDeactivate: [unsavedChangesGuard],
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
