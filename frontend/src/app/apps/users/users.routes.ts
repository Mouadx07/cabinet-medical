import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { unsavedChangesGuard } from '../../ui/form-view/unsaved-changes.guard';

/** Routes of the "users" app (T-21), lazy-loaded from /apps/users (Admin only, EF-08 → EF-11). */
export default [
  {
    path: '',
    title: appLabel('users'),
    loadComponent: () => import('./users-list.page').then((m) => m.UsersListPage),
  },
  {
    path: 'new',
    title: appLabel('users'),
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () => import('./user-form.page').then((m) => m.UserFormPage),
  },
  {
    path: ':id',
    title: appLabel('users'),
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () => import('./user-form.page').then((m) => m.UserFormPage),
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
