import { ChangeDetectionStrategy, Component } from '@angular/core';

import { fr } from '../../i18n/fr';

/** MediCAB's own mark (pulse line on a rounded square) and name — never Odoo's (D-42). */
@Component({
  selector: 'mc-brand-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex shrink-0 items-center gap-2.5' },
  template: `
    <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
      <rect width="30" height="30" rx="9" class="fill-primary" />
      <path
        d="M8 16h4l2-5 3 9 2-4h3"
        fill="none"
        class="stroke-on-primary"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
    <span class="font-display text-18 font-extrabold tracking-[-0.3px] text-text">{{ name }}</span>
  `,
})
export class BrandLogo {
  protected readonly name = fr.app.name;
}
