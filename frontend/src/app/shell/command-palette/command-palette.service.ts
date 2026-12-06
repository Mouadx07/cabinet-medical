import { Injectable, signal } from '@angular/core';

/** Opens and closes the Ctrl+K palette (EF-69) from anywhere: the shortcut, the navbar
 * search button. The palette itself is mounted once, at the root. */
@Injectable({ providedIn: 'root' })
export class CommandPaletteService {
  private readonly openSignal = signal(false);

  readonly isOpen = this.openSignal.asReadonly();

  open(): void {
    this.openSignal.set(true);
  }

  close(): void {
    this.openSignal.set(false);
  }
}
