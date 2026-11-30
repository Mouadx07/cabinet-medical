import { Injectable, inject } from '@angular/core';
import { MessageService } from 'primeng/api';

import { fr } from '../../i18n/fr';

/** Brief, precise notifications (cahier §9.4), shown by the PrimeNG toast host in App. */
@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly messages = inject(MessageService);

  success(detail: string): void {
    this.messages.add({ severity: 'success', detail, life: 4000 });
  }

  error(detail: string): void {
    this.messages.add({ severity: 'error', summary: fr.errors.toastSummary, detail, life: 6000 });
  }
}
