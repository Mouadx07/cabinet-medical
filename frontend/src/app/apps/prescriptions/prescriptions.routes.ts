import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { AppPlaceholderPage } from '../../shell/app-placeholder/app-placeholder.page';
import { unsavedChangesGuard } from '../../ui/form-view/unsaved-changes.guard';
import { PrescriptionFormPage } from './prescription-form.page';

/**
 * Routes of the "prescriptions" app, lazy-loaded from /apps/prescriptions behind the app
 * guard (doctor only: `clinical_drafts.edit`, `records.view_clinical`). A prescription is
 * created from its consultation (« Prescrire ») and edited at `:id` (T-39). The list of
 * prescriptions at the app root comes with its own task.
 */
export default [
  {
    path: '',
    component: AppPlaceholderPage,
    title: appLabel('prescriptions'),
    data: { appId: 'prescriptions' },
  },
  {
    path: ':id',
    component: PrescriptionFormPage,
    title: appLabel('prescriptions'),
    canDeactivate: [unsavedChangesGuard],
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
