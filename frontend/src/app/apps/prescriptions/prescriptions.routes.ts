import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { unsavedChangesGuard } from '../../ui/form-view/unsaved-changes.guard';
import { PrescriptionFormPage } from './prescription-form.page';

/**
 * Routes of the "prescriptions" app, lazy-loaded from /apps/prescriptions behind the app
 * guard (doctor only: `clinical_drafts.edit`, `records.view_clinical`). A prescription is
 * created from its consultation (« Prescrire ») and edited at `:id` (T-39). The app root lists
 * every prescription (status, period, patient search).
 */
export default [
  {
    path: '',
    title: appLabel('prescriptions'),
    loadComponent: () => import('./prescriptions-list.page').then((m) => m.PrescriptionsListPage),
  },
  {
    path: ':id',
    component: PrescriptionFormPage,
    title: appLabel('prescriptions'),
    canDeactivate: [unsavedChangesGuard],
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
