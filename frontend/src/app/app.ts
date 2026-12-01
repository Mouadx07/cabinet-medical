import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ToastModule } from 'primeng/toast';

import { AuthService } from './core/auth/auth.service';
import { InactivityService } from './core/auth/inactivity.service';
import { InactivityWarningDialog } from './core/auth/inactivity-warning.dialog';
import { SessionExpiredDialog } from './core/auth/session-expired.dialog';
import { TOAST_PASS_THROUGH } from './ui/primeng/pass-through';

/**
 * Root: the routed screen, the session dialogs (EF-04, §9.4) and the single toast host
 * (PrimeNG unstyled, dressed with our tokens by the global pass-through in
 * ui/primeng/pass-through.ts). While a session dialog is open the page is inert: not focusable,
 * hidden from screen readers, but alive so its input is kept.
 */
@Component({
  selector: 'app-root',
  imports: [RouterOutlet, ToastModule, SessionExpiredDialog, InactivityWarningDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div [attr.inert]="blocked() ? '' : null" [attr.aria-hidden]="blocked() ? true : null">
      <router-outlet />
    </div>
    <mc-session-expired-dialog />
    <mc-inactivity-warning-dialog />
    <p-toast position="top-right" [pt]="toastPt" />
  `,
})
export class App {
  private readonly auth = inject(AuthService);
  private readonly inactivity = inject(InactivityService);
  protected readonly blocked = computed(
    () => this.auth.status() === 'expired' || this.inactivity.warningVisible(),
  );
  protected readonly toastPt = TOAST_PASS_THROUGH;
}
