import { Injectable } from '@angular/core';

/**
 * Full-page navigations. A logout reloads the document so nothing the previous user saw
 * stays in memory (EF-05). Behind a service so tests can observe it.
 */
@Injectable({ providedIn: 'root' })
export class BrowserLocation {
  replace(url: string): void {
    window.location.replace(url);
  }

  reload(): void {
    window.location.reload();
  }
}
