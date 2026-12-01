import { Routes } from '@angular/router';

import { appGuard, authGuard, guestGuard, signedInGuard } from './core/auth/auth.guards';
import { fr } from './i18n/fr';
import { unsavedChangesGuard } from './ui/form-view/unsaved-changes.guard';

/**
 * Every screen is lazy-loaded (cahier §10.1) so the initial bundle stays small (ENF-15).
 * Protected routes need a session (EF-07) and, for the apps, a role allowed by the §3.2
 * matrix (`canMatch`: a forbidden app's code is never downloaded). The sign-in pages,
 * 403/404 and the design-system page are public.
 */
export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: fr.pages.launcher.title,
    canActivate: [authGuard],
    loadComponent: () => import('./shell/launcher/launcher.page').then((m) => m.LauncherPage),
  },
  {
    path: 'login',
    title: fr.pages.login.title,
    canActivate: [guestGuard],
    loadComponent: () => import('./core/auth/pages/login.page').then((m) => m.LoginPage),
  },
  {
    path: 'mot-de-passe-oublie',
    title: fr.pages.forgotPassword.title,
    loadComponent: () =>
      import('./core/auth/pages/forgot-password.page').then((m) => m.ForgotPasswordPage),
  },
  {
    // Path fixed by the e-mailed link (backend `accounts.auth_services.reset_link`).
    path: 'reinitialiser-mot-de-passe',
    title: fr.pages.resetPassword.title,
    loadComponent: () =>
      import('./core/auth/pages/reset-password.page').then((m) => m.ResetPasswordPage),
  },
  {
    path: 'changer-mot-de-passe',
    title: fr.pages.changePassword.title,
    canActivate: [signedInGuard],
    loadComponent: () =>
      import('./core/auth/pages/change-password.page').then((m) => m.ChangePasswordPage),
  },
  {
    // T-13: every app is framed by the navbar of the shell (cahier §9.3).
    path: 'apps',
    loadComponent: () => import('./shell/app-layout/app-layout').then((m) => m.AppLayout),
    children: [
      {
        path: 'patients',
        canMatch: [appGuard('patients')],
        loadChildren: () => import('./apps/patients/patients.routes'),
      },
      {
        path: 'agenda',
        canMatch: [appGuard('agenda')],
        loadChildren: () => import('./apps/agenda/agenda.routes'),
      },
      {
        path: 'waiting-room',
        canMatch: [appGuard('waiting-room')],
        loadChildren: () => import('./apps/waiting-room/waiting-room.routes'),
      },
      {
        path: 'consultations',
        canMatch: [appGuard('consultations')],
        loadChildren: () => import('./apps/consultations/consultations.routes'),
      },
      {
        path: 'prescriptions',
        canMatch: [appGuard('prescriptions')],
        loadChildren: () => import('./apps/prescriptions/prescriptions.routes'),
      },
      {
        path: 'billing',
        canMatch: [appGuard('billing')],
        loadChildren: () => import('./apps/billing/billing.routes'),
      },
      {
        path: 'dashboards',
        canMatch: [appGuard('dashboards')],
        loadChildren: () => import('./apps/dashboards/dashboards.routes'),
      },
      {
        path: 'audit',
        canMatch: [appGuard('audit')],
        loadChildren: () => import('./apps/audit/audit.routes'),
      },
      {
        path: 'users',
        canMatch: [appGuard('users')],
        loadChildren: () => import('./apps/users/users.routes'),
      },
      {
        path: 'settings',
        canMatch: [appGuard('settings')],
        loadChildren: () => import('./apps/settings/settings.routes'),
      },
      { path: '**', redirectTo: '/404' },
    ],
  },
  {
    path: 'design-system',
    title: fr.pages.designSystem.title,
    canDeactivate: [unsavedChangesGuard],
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
