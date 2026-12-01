import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ToastMessageOptions } from 'primeng/api';
import { ToastModule } from 'primeng/toast';
import { ToastPassThrough } from 'primeng/types/toast';

import { AuthService } from './core/auth/auth.service';
import { InactivityService } from './core/auth/inactivity.service';
import { InactivityWarningDialog } from './core/auth/inactivity-warning.dialog';
import { SessionExpiredDialog } from './core/auth/session-expired.dialog';
import { fr } from './i18n/fr';

/** Left accent of a toast per severity — Tailwind classes mapped to tokens, no hex. */
const SEVERITY_ACCENT: Record<string, string> = {
  success: 'border-l-success',
  info: 'border-l-info',
  warn: 'border-l-warning',
  error: 'border-l-danger',
};

export function toastMessageClass(message: ToastMessageOptions | null | undefined): string {
  const accent = SEVERITY_ACCENT[message?.severity ?? 'info'] ?? SEVERITY_ACCENT['info'];
  return `rounded-control border border-l-4 border-border bg-surface text-text shadow-md ${accent}`;
}

/**
 * Root: the routed screen, the session dialogs (EF-04, §9.4) and the single toast host
 * (PrimeNG unstyled, dressed with our tokens through pass-through classes; T-14 completes
 * the PrimeNG styling). While a session dialog is open the page is inert: not focusable,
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
  protected readonly toastPt: ToastPassThrough = {
    root: { class: 'fixed top-4 right-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2' },
    message: ({ instance }) => ({
      class: toastMessageClass((instance as { message?: ToastMessageOptions }).message),
    }),
    messageContent: { class: 'flex items-start gap-3 p-3' },
    messageIcon: { class: 'mt-0.5 h-4 w-4 shrink-0' },
    messageText: { class: 'flex-1' },
    summary: { class: 'text-sm font-semibold' },
    detail: { class: 'text-sm' },
    closeButton: {
      class: 'rounded-control p-1 text-text-muted hover:text-text',
      'aria-label': fr.actions.close,
    },
    closeIcon: { class: 'h-3 w-3' },
  };
}
