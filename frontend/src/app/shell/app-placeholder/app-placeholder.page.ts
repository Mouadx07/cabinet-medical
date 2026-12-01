import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { LucideConstruction } from '@lucide/angular';

import { appLabel } from '../../core/apps/app-registry';
import { AppId, fr } from '../../i18n/fr';
import { MessagePage } from '../../ui/states/message-page';

/** Temporary page for an app whose screens are not built yet (replaced app by app). */
@Component({
  selector: 'mc-app-placeholder-page',
  imports: [MessagePage, LucideConstruction],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 flex-col' },
  template: `
    <mc-message-page [heading]="label()" [body]="pending" [fullScreen]="false">
      <svg icon lucideConstruction [size]="48"></svg>
    </mc-message-page>
  `,
})
export class AppPlaceholderPage {
  /** Bound from the route data (withComponentInputBinding). */
  readonly appId = input.required<AppId>();

  protected readonly label = computed(() => appLabel(this.appId()));
  protected readonly pending = fr.pages.appPlaceholder.pending;
}
