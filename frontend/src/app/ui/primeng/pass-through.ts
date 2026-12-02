import { ToastMessageOptions } from 'primeng/api';
import { GlobalPassThrough } from 'primeng/config';
import { ToastPassThrough } from 'primeng/types/toast';

import { fr } from '../../i18n/fr';

/**
 * PrimeNG runs unstyled (D-37, §9.1): it gives behaviour and accessibility, and this
 * global pass-through dresses each component we use with Tailwind classes mapped to the
 * design tokens (no hex, so light and dark both work). Register a component here the first
 * time an app uses it, and show it on /design-system.
 */

/** Tint background + ink icon per severity (ui-identity §2: flat tints, no left border). */
const SEVERITY_CLASSES: Record<string, { readonly box: string; readonly icon: string }> = {
  success: { box: 'bg-success-tint', icon: 'text-success' },
  info: { box: 'bg-info-tint', icon: 'text-info' },
  warn: { box: 'bg-warning-tint', icon: 'text-warning' },
  error: { box: 'bg-danger-tint', icon: 'text-danger' },
};

function severityClasses(message: ToastMessageOptions | null | undefined) {
  return SEVERITY_CLASSES[message?.severity ?? 'info'] ?? SEVERITY_CLASSES['info'];
}

export function toastMessageClass(message: ToastMessageOptions | null | undefined): string {
  return `rounded-control border border-border text-text shadow-overlay ${severityClasses(message).box}`;
}

export function toastIconClass(message: ToastMessageOptions | null | undefined): string {
  return `mt-0.5 h-4 w-4 shrink-0 ${severityClasses(message).icon}`;
}

interface WithMessage {
  instance: unknown;
}
const messageOf = ({ instance }: WithMessage) =>
  (instance as { message?: ToastMessageOptions }).message;

/**
 * Toast. PrimeNG 21 forwards only the component [pt] input (not the global config) to its
 * inner p-toastItem, so the toast host also binds this object: `<p-toast [pt]="…" />`.
 */
export const TOAST_PASS_THROUGH: ToastPassThrough = {
  root: { class: 'fixed top-4 right-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2' },
  message: (options: WithMessage) => ({ class: toastMessageClass(messageOf(options)) }),
  messageContent: { class: 'flex items-start gap-3 p-3' },
  messageIcon: (options: WithMessage) => ({ class: toastIconClass(messageOf(options)) }),
  messageText: { class: 'flex-1' },
  summary: { class: 'text-sm font-semibold' },
  detail: { class: 'text-sm' },
  closeButton: {
    class:
      'rounded-chip p-1 text-text-muted transition-colors duration-fast hover:bg-surface hover:text-text',
    'aria-label': fr.actions.close,
  },
  closeIcon: { class: 'h-3 w-3' },
};

/**
 * Undo toast (EF-28): same look, but at the bottom centre of the screen so it never hides
 * the other notifications; its message template adds « Annuler l’action » (App).
 */
export const UNDO_TOAST_PASS_THROUGH: ToastPassThrough = {
  ...TOAST_PASS_THROUGH,
  root: {
    class:
      'fixed bottom-4 left-1/2 z-50 flex w-[28rem] max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-col gap-2',
  },
};

export const MEDICAB_PASS_THROUGH: GlobalPassThrough = {
  toast: TOAST_PASS_THROUGH,
};
