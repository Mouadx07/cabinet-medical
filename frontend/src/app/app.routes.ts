import { Routes } from '@angular/router';

import { fr } from './i18n/fr';

/**
 * Every screen is lazy-loaded (cahier §10.1) so the initial bundle stays small (ENF-15).
 * Guards (authentication, roles) are added in T-12.
 */
export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: fr.pages.launcher.title,
    loadComponent: () => import('./shell/launcher/launcher.page').then((m) => m.LauncherPage),
  },
  {
    path: 'login',
    title: fr.pages.login.title,
    loadComponent: () => import('./core/auth/login.page').then((m) => m.LoginPage),
  },
  {
    path: 'apps',
    children: [
      { path: 'patients', loadChildren: () => import('./apps/patients/patients.routes') },
      { path: 'agenda', loadChildren: () => import('./apps/agenda/agenda.routes') },
      {
        path: 'waiting-room',
        loadChildren: () => import('./apps/waiting-room/waiting-room.routes'),
      },
      {
        path: 'consultations',
        loadChildren: () => import('./apps/consultations/consultations.routes'),
      },
      {
        path: 'prescriptions',
        loadChildren: () => import('./apps/prescriptions/prescriptions.routes'),
      },
      { path: 'billing', loadChildren: () => import('./apps/billing/billing.routes') },
      { path: 'dashboards', loadChildren: () => import('./apps/dashboards/dashboards.routes') },
      { path: 'audit', loadChildren: () => import('./apps/audit/audit.routes') },
      { path: 'users', loadChildren: () => import('./apps/users/users.routes') },
      { path: 'settings', loadChildren: () => import('./apps/settings/settings.routes') },
      { path: '**', redirectTo: '/404' },
    ],
  },
  {
    path: 'design-system',
    title: fr.pages.designSystem.title,
    loadComponent: () =>
      import('./design-system/design-system.page').then((m) => m.DesignSystemPage),
  },
  {
    path: '403',
    title: fr.pages.forbidden.title,
    loadComponent: () => import('./shell/error-pages/forbidden.page').then((m) => m.ForbiddenPage),
  },
  {
    path: '404',
    title: fr.pages.notFound.title,
    loadComponent: () => import('./shell/error-pages/not-found.page').then((m) => m.NotFoundPage),
  },
  {
    path: '**',
    title: fr.pages.notFound.title,
    loadComponent: () => import('./shell/error-pages/not-found.page').then((m) => m.NotFoundPage),
  },
];
