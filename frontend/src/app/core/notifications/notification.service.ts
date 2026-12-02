import { Injectable, inject } from '@angular/core';
import { MessageService, ToastMessageOptions } from 'primeng/api';

import { fr } from '../../i18n/fr';

/** Key of the undo toast host (App): its messages carry an « Annuler l’action » button. */
export const UNDO_TOAST_KEY = 'undo';
/** EF-28: the undo button stays 5 s. */
export const UNDO_LIFE_MS = 5000;

/** Data of an undo toast message. */
export interface UndoData {
  undo: (() => void) | null;
}

/** Brief, precise notifications (cahier §9.4), shown by the PrimeNG toast hosts in App. */
@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly messages = inject(MessageService);

  success(detail: string): void {
    this.messages.add({ severity: 'success', detail, life: 4000 });
  }

  error(detail: string): void {
    this.messages.add({ severity: 'error', summary: fr.errors.toastSummary, detail, life: 6000 });
  }

  /**
   * Success with an « Annuler l’action » button for 5 s (EF-28). A newer undo toast replaces
   * the previous one: only the last action can be undone.
   */
  undoable(detail: string, undo: () => void): void {
    this.messages.clear(UNDO_TOAST_KEY);
    const data: UndoData = { undo };
    this.messages.add({
      key: UNDO_TOAST_KEY,
      severity: 'success',
      detail,
      life: UNDO_LIFE_MS,
      data,
    });
  }

  /** The button of an undo toast was pressed: run the undo once and close the toast. */
  runUndo(message: ToastMessageOptions): void {
    const data = message.data as UndoData | undefined;
    const undo = data?.undo;
    if (data) data.undo = null;
    this.messages.clear(UNDO_TOAST_KEY);
    undo?.();
  }
}
