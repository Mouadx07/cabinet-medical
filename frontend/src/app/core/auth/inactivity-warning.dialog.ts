import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { fr } from '../../i18n/fr';
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../../ui/buttons/button-classes';
import { ModalDialog } from '../../ui/dialog/modal-dialog';
import { InactivityService } from './inactivity.service';

/** EF-04: warning 2 min before the inactivity logout, with a live countdown. */
@Component({
  selector: 'mc-inactivity-warning-dialog',
  imports: [ModalDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-modal-dialog
      [open]="inactivity.warningVisible()"
      [heading]="text.heading"
      dialogRole="alertdialog"
    >
      <p body data-testid="inactivity-countdown">{{ message() }}</p>
      <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" [class]="secondaryClass" (click)="inactivity.logoutNow()">
          {{ text.logout }}
        </button>
        <button
          type="button"
          [class]="primaryClass"
          cdkFocusInitial
          (click)="inactivity.stayConnected()"
        >
          {{ text.stay }}
        </button>
      </div>
    </mc-modal-dialog>
  `,
})
export class InactivityWarningDialog {
  protected readonly inactivity = inject(InactivityService);
  protected readonly text = fr.pages.inactivity;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;

  protected readonly message = computed(() => {
    const seconds = this.inactivity.secondsLeft();
    const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    return this.text.body(time);
  });
}
