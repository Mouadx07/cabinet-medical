import { ChangeDetectionStrategy, Component } from '@angular/core';
import { LucideLogIn } from '@lucide/angular';

import { fr } from '../../i18n/fr';
import { MessagePage } from '../../ui/states/message-page';

/** Placeholder: the real login page (form, errors, reset links) is built in T-12. */
@Component({
  selector: 'mc-login-page',
  imports: [MessagePage, LucideLogIn],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-message-page [heading]="text.heading" [body]="text.pending" [showBackLink]="false">
      <svg icon lucideLogIn [size]="48"></svg>
    </mc-message-page>
  `,
})
export class LoginPage {
  protected readonly text = fr.pages.login;
}
