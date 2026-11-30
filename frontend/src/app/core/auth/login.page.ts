import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { LucideLogIn } from '@lucide/angular';

import { fr } from '../../i18n/fr';
import { MessagePage } from '../../ui/states/message-page';
import { ServiceStatusService } from '../health/service-status.service';

/**
 * Placeholder: the real login page (form, errors, reset links) is built in T-12.
 * It already checks the backend through the generated API client (ENF-29) and warns
 * when the service is down, so nobody types credentials into a dead form.
 */
@Component({
  selector: 'mc-login-page',
  imports: [MessagePage, LucideLogIn],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-message-page [heading]="text.heading" [body]="text.pending" [showBackLink]="false">
      <svg icon lucideLogIn [size]="48"></svg>
      @if (serviceStatus.status() === 'down') {
        <p
          role="alert"
          class="mt-4 rounded-control border border-l-4 border-danger px-3 py-2 text-left text-sm text-text"
        >
          {{ text.serviceDown }}
        </p>
      }
    </mc-message-page>
  `,
})
export class LoginPage {
  protected readonly text = fr.pages.login;
  protected readonly serviceStatus = inject(ServiceStatusService);

  constructor() {
    void this.serviceStatus.refresh();
  }
}
