import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { fr } from '../../i18n/fr';
import { unsavedChangesGuard } from '../../ui/form-view/unsaved-changes.guard';

/**
 * Routes of the "billing" app (T-41), lazy-loaded from /apps/billing behind the app guard
 * (`billing.view`: Médecin, Secrétaire, Responsable read only, §3.2). Each screen shows the
 * actions of the role; the API refuses the others.
 */
export default [
  {
    path: '',
    title: appLabel('billing'),
    loadComponent: () => import('./invoices-list.page').then((m) => m.InvoicesListPage),
  },
  {
    path: 'cloture',
    title: `${fr.pages.billing.cashClosing.title} · ${appLabel('billing')}`,
    loadComponent: () => import('./cash-closing.page').then((m) => m.CashClosingPage),
  },
  {
    path: ':id',
    title: `${fr.pages.billing.menus.invoices} · ${appLabel('billing')}`,
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () => import('./invoice-form.page').then((m) => m.InvoiceFormPage),
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
