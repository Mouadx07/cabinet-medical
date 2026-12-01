import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { fr } from '../../i18n/fr';
import { unsavedChangesGuard } from '../../ui/form-view/unsaved-changes.guard';

/**
 * Routes of the "patients" app (T-23), lazy-loaded from /apps/patients behind the app guard
 * (Médecin and Secrétaire: `patients.view`, `patients.manage` and `patients.merge`, §3.2).
 */
export default [
  {
    path: '',
    title: appLabel('patients'),
    loadComponent: () => import('./patients-list.page').then((m) => m.PatientsListPage),
  },
  {
    path: 'archives',
    title: `${fr.pages.patients.archivedTitle} · ${appLabel('patients')}`,
    data: { archived: true },
    loadComponent: () => import('./patients-list.page').then((m) => m.PatientsListPage),
  },
  {
    path: 'doublons',
    title: `${fr.pages.patients.merge.title} · ${appLabel('patients')}`,
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () => import('./patient-merge.page').then((m) => m.PatientMergePage),
  },
  {
    path: 'new',
    title: appLabel('patients'),
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () => import('./patient-form.page').then((m) => m.PatientFormPage),
  },
  {
    path: ':id',
    title: appLabel('patients'),
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () => import('./patient-form.page').then((m) => m.PatientFormPage),
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
