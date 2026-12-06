import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { fr } from '../../i18n/fr';
import { unsavedChangesGuard } from '../../ui/form-view/unsaved-changes.guard';

const menus = fr.pages.settings.menus;
const title = (page: string): string => `${page} · ${appLabel('settings')}`;

/**
 * Routes of the "settings" app (T-24), lazy-loaded from /apps/settings behind the app guard:
 * Responsable only (§3.2 « Gérer actes, tarifs, horaires, congés, en-tête des documents »,
 * D-02, D-09). EF-45, EF-60 → EF-62; AMO reimbursement rules EF-64 (T-53, D-60).
 */
export default [
  {
    path: '',
    title: title(menus.clinic),
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () => import('./clinic.page').then((m) => m.ClinicPage),
  },
  {
    path: 'horaires',
    title: title(menus.hours),
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () => import('./hours.page').then((m) => m.HoursPage),
  },
  {
    path: 'fermetures',
    title: title(menus.closures),
    loadComponent: () => import('./closures-list.page').then((m) => m.ClosuresListPage),
  },
  {
    path: 'fermetures/:id',
    title: title(menus.closures),
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () => import('./closure-form.page').then((m) => m.ClosureFormPage),
  },
  {
    path: 'types-rendez-vous',
    title: title(menus.types),
    loadComponent: () =>
      import('./appointment-types-list.page').then((m) => m.AppointmentTypesListPage),
  },
  {
    path: 'types-rendez-vous/:id',
    title: title(menus.types),
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () =>
      import('./appointment-type-form.page').then((m) => m.AppointmentTypeFormPage),
  },
  {
    path: 'actes',
    title: title(menus.acts),
    loadComponent: () => import('./acts-list.page').then((m) => m.ActsListPage),
  },
  {
    path: 'actes/:id',
    title: title(menus.acts),
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () => import('./act-form.page').then((m) => m.ActFormPage),
  },
  {
    path: 'remboursements',
    title: title(menus.rules),
    loadComponent: () =>
      import('./reimbursement-rules-list.page').then((m) => m.ReimbursementRulesListPage),
  },
  {
    path: 'remboursements/:id',
    title: title(menus.rules),
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () =>
      import('./reimbursement-rule-form.page').then((m) => m.ReimbursementRuleFormPage),
  },
  {
    path: 'medecins',
    title: title(menus.doctors),
    loadComponent: () => import('./doctors-list.page').then((m) => m.DoctorsListPage),
  },
  {
    path: 'medecins/:id',
    title: title(menus.doctors),
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () => import('./doctor-form.page').then((m) => m.DoctorFormPage),
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
