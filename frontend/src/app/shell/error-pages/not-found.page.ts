import { ChangeDetectionStrategy, Component } from '@angular/core';
import { LucideSearchX } from '@lucide/angular';

import { fr } from '../../i18n/fr';
import { MessagePage } from '../../ui/states/message-page';

/** Dedicated 404 page (cahier §9.4). */
@Component({
  selector: 'mc-not-found-page',
  imports: [MessagePage, LucideSearchX],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-message-page [heading]="text.heading" [body]="text.body">
      <svg icon lucideSearchX [size]="48"></svg>
    </mc-message-page>
  `,
})
export class NotFoundPage {
  protected readonly text = fr.pages.notFound;
}
