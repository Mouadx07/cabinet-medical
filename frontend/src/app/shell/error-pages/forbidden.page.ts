import { ChangeDetectionStrategy, Component } from '@angular/core';
import { LucideShieldX } from '@lucide/angular';

import { fr } from '../../i18n/fr';
import { MessagePage } from '../../ui/states/message-page';

/** Dedicated 403 page (cahier §9.4); role guards redirect here from T-12. */
@Component({
  selector: 'mc-forbidden-page',
  imports: [MessagePage, LucideShieldX],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-message-page [heading]="text.heading" [body]="text.body">
      <svg icon lucideShieldX [size]="48"></svg>
    </mc-message-page>
  `,
})
export class ForbiddenPage {
  protected readonly text = fr.pages.forbidden;
}
