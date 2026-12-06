import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ToastMessageOptions } from 'primeng/api';
import { RouterOutlet } from '@angular/router';
import { ToastModule } from 'primeng/toast';

import { AuthService } from './core/auth/auth.service';
import { InactivityService } from './core/auth/inactivity.service';
import { InactivityWarningDialog } from './core/auth/inactivity-warning.dialog';
import { SessionExpiredDialog } from './core/auth/session-expired.dialog';
import { NotificationService, UNDO_TOAST_KEY } from './core/notifications/notification.service';
import { fr } from './i18n/fr';
import { CommandPalette } from './shell/command-palette/command-palette';
import { LINK_CLASS } from './ui/buttons/button-classes';
import { TOAST_PASS_THROUGH, UNDO_TOAST_PASS_THROUGH } from './ui/primeng/pass-through';

/**
 * Root: the routed screen with the Ctrl+K palette (EF-69), the session dialogs (EF-04, §9.4) and the toast hosts (PrimeNG
 * unstyled, dressed with our tokens by the pass-through in ui/primeng/pass-through.ts): the
 * notifications, and the undo toast of EF-28 (« Annuler l’action » for 5 s). While a session
 * dialog is open the page is inert: not focusable, hidden from screen readers, but alive so
 * its input is kept.
 */
@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    ToastModule,
    SessionExpiredDialog,
    InactivityWarningDialog,
    CommandPalette,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div [attr.inert]="blocked() ? '' : null" [attr.aria-hidden]="blocked() ? true : null">
      <router-outlet />
      <mc-command-palette />
    </div>
    <mc-session-expired-dialog />
    <mc-inactivity-warning-dialog />
    <p-toast position="top-right" [pt]="toastPt" />
    <p-toast [key]="undoKey" position="bottom-center" [pt]="undoToastPt">
      <ng-template #message let-message>
        <p class="flex-1 text-sm" data-testid="undo-detail">{{ message.detail }}</p>
        <button
          type="button"
          data-testid="undo-action"
          [class]="linkClass + ' shrink-0 text-sm font-semibold'"
          (click)="undo(message)"
        >
          {{ undoLabel }}
        </button>
      </ng-template>
    </p-toast>
  `,
})
export class App {
  private readonly auth = inject(AuthService);
  private readonly inactivity = inject(InactivityService);
  protected readonly blocked = computed(
    () => this.auth.status() === 'expired' || this.inactivity.warningVisible(),
  );
  private readonly notifications = inject(NotificationService);
  protected readonly toastPt = TOAST_PASS_THROUGH;
  protected readonly undoToastPt = UNDO_TOAST_PASS_THROUGH;
  protected readonly undoKey = UNDO_TOAST_KEY;
  protected readonly undoLabel = fr.actions.undo;
  protected readonly linkClass = LINK_CLASS;

  protected undo(message: ToastMessageOptions): void {
    this.notifications.runUndo(message);
  }
}
