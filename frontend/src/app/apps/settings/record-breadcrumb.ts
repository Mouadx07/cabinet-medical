import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { fr } from '../../i18n/fr';
import { LINK_CLASS } from '../../ui/buttons/button-classes';
import { SETTINGS_URL } from './settings.model';

/**
 * « Paramètres / Actes / CS — Consultation » above a record form; another app gives its own
 * root (« Facturation / Factures / Facture FAC-… »).
 */
@Component({
  selector: 'mc-record-breadcrumb',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav [attr.aria-label]="text.breadcrumb" class="mx-auto w-full max-w-[1100px] text-sm">
      <ol class="flex flex-wrap items-center gap-2 text-text-muted">
        <li>
          <a [routerLink]="appUrl()" [class]="linkClass">{{ appLabel() }}</a>
        </li>
        <li aria-hidden="true">/</li>
        <li>
          <a [routerLink]="listUrl()" [class]="linkClass">{{ listLabel() }}</a>
        </li>
        <li aria-hidden="true">/</li>
        <li
          aria-current="page"
          class="min-w-0 font-semibold text-text wrap-anywhere"
          data-testid="breadcrumb-current"
        >
          {{ current() }}
        </li>
      </ol>
    </nav>
  `,
})
export class RecordBreadcrumb {
  readonly listUrl = input.required<string>();
  readonly listLabel = input.required<string>();
  readonly current = input.required<string>();
  readonly appUrl = input<string>(SETTINGS_URL);
  readonly appLabel = input<string>(fr.apps.settings);

  protected readonly text = fr.pages.settings;
  protected readonly linkClass = LINK_CLASS;
}
