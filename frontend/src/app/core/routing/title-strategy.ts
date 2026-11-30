import { Injectable, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';

import { fr } from '../../i18n/fr';

/** Browser tab title: "<page> · MediCAB" (or just "MediCAB"). */
@Injectable({ providedIn: 'root' })
export class MedicabTitleStrategy extends TitleStrategy {
  private readonly title = inject(Title);

  override updateTitle(snapshot: RouterStateSnapshot): void {
    const page = this.buildTitle(snapshot);
    this.title.setTitle(page ? `${page}${fr.app.titleSuffix}` : fr.app.name);
  }
}
