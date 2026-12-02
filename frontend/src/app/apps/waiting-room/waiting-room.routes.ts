import { Routes } from '@angular/router';

import { appLabel } from '../../core/apps/app-registry';
import { fr } from '../../i18n/fr';

/**
 * Routes of the "waiting-room" app (T-28), lazy-loaded from /apps/waiting-room behind the
 * app guard (Médecin, Secrétaire: `waiting_room.manage`, §3.2): today's board (EF-31) and
 * the day-closing wizard (EF-32).
 */
export default [
  {
    path: '',
    title: appLabel('waiting-room'),
    loadComponent: () => import('./waiting-room.page').then((m) => m.WaitingRoomPage),
  },
  {
    path: 'cloture',
    title: fr.pages.waitingRoom.dayClosing.title,
    loadComponent: () => import('./day-closing.page').then((m) => m.DayClosingPage),
  },
  { path: '**', redirectTo: '/404' },
] satisfies Routes;
