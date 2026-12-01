import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

import { ApiError } from '../../core/http/api-error';
import { fr } from '../../i18n/fr';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SPINNER_CLASS,
} from '../buttons/button-classes';
import { ModalDialog } from '../dialog/modal-dialog';
import { EMPTY_VALUE, formatDate, formatTime } from '../format/format';

/** One field whose saved value differs from the user's input. */
export interface FieldDifference {
  readonly field: string;
  readonly label: string;
  readonly mine: string;
  readonly theirs: string;
}

/** What the 409 `stale_version` body says (D-23): who saved the record, and when. */
export interface StaleVersion {
  readonly modifiedBy: string | null;
  readonly modifiedAt: string | null;
  /** The API's French message, used when the author is unknown. */
  readonly message: string;
}

export function staleVersionOf(error: ApiError): StaleVersion {
  const by = error.extra['modified_by'];
  const at = error.extra['modified_at'];
  return {
    modifiedBy: typeof by === 'string' && by.trim() !== '' ? by : null,
    modifiedAt: typeof at === 'string' && at !== '' ? at : null,
    message: error.message,
  };
}

/**
 * « Modifié par X à HH:MM » (RG-26): the time alone when the change is from today
 * (Africa/Casablanca), the date too otherwise, so an older change is never read as today's.
 */
export function staleSentence(stale: StaleVersion, now: Date = new Date()): string {
  const text = fr.formView;
  if (!stale.modifiedBy || !stale.modifiedAt || formatTime(stale.modifiedAt) === EMPTY_VALUE) {
    return stale.message;
  }
  const time = formatTime(stale.modifiedAt);
  const date = formatDate(stale.modifiedAt);
  const when = date === formatDate(now) ? text.staleAt(time) : text.staleOn(date, time);
  return text.staleBody(stale.modifiedBy, when);
}

/**
 * Dialog of a save refused for a stale version (RG-26, HTTP 409): names who changed the
 * record and when, then lets the user reload the record (their input is dropped), compare
 * their input with the saved version, or go back to their input (nothing is overwritten:
 * a new save is refused again until the record is reloaded).
 */
@Component({
  selector: 'mc-stale-version-dialog',
  imports: [ModalDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mc-modal-dialog
      [open]="stale() !== null"
      [heading]="text.staleHeading"
      dialogRole="alertdialog"
      [dismissible]="true"
      [wide]="differences() !== null"
      (dismissed)="continueEditing.emit()"
    >
      <div body data-testid="stale-dialog">
        <p data-testid="stale-sentence" class="text-14 text-text">{{ sentence() }}</p>
        <p class="mt-1">{{ text.staleKept }}</p>
      </div>
      @if (comparing()) {
        <p role="status" class="mb-3 flex items-center gap-2 text-13 text-text-muted">
          <span [class]="spinnerClass" aria-hidden="true"></span>{{ text.comparing }}
        </p>
      } @else if (compareError()) {
        <p role="alert" class="mb-3 text-13 font-medium text-danger">{{ text.compareError }}</p>
      } @else if (differences(); as rows) {
        @if (rows.length === 0) {
          <p data-testid="no-difference" class="mb-3 text-13 text-text-muted">
            {{ text.noDifference }}
          </p>
        } @else {
          <div class="mb-3 max-h-64 overflow-auto rounded-control border border-border">
            <table data-testid="stale-differences" class="w-full text-left text-13">
              <caption class="sr-only">
                {{
                  text.compareCaption
                }}
              </caption>
              <thead class="bg-surface-muted text-text-muted">
                <tr>
                  <th scope="col" class="px-3 py-2 font-medium">{{ text.field }}</th>
                  <th scope="col" class="px-3 py-2 font-medium">{{ text.mine }}</th>
                  <th scope="col" class="px-3 py-2 font-medium">{{ text.theirs }}</th>
                </tr>
              </thead>
              <tbody>
                @for (row of rows; track row.field) {
                  <tr class="border-t border-border" [attr.data-field]="row.field">
                    <th scope="row" class="px-3 py-2 font-medium text-text">{{ row.label }}</th>
                    <td class="px-3 py-2 text-text">{{ row.mine }}</td>
                    <td class="px-3 py-2 text-text">{{ row.theirs }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      }
      <div class="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          data-testid="stale-continue"
          [class]="secondaryClass"
          (click)="continueEditing.emit()"
        >
          {{ text.continueEditing }}
        </button>
        @if (canCompare()) {
          <button
            type="button"
            data-testid="stale-compare"
            [class]="secondaryClass"
            [disabled]="comparing()"
            (click)="compare.emit()"
          >
            {{ text.compare }}
          </button>
        }
        <button
          type="button"
          data-testid="stale-reload"
          [class]="primaryClass"
          (click)="reload.emit()"
        >
          {{ text.reload }}
        </button>
      </div>
    </mc-modal-dialog>
  `,
})
export class StaleVersionDialog {
  /** The refused save; `null` = closed. */
  readonly stale = input<StaleVersion | null>(null);
  /** « Comparer les versions » is offered only when the form can load the saved version. */
  readonly canCompare = input(false);
  readonly comparing = input(false);
  readonly compareError = input(false);
  /** Rows of the comparison; `null` until the user asks for it. */
  readonly differences = input<readonly FieldDifference[] | null>(null);

  readonly reload = output();
  readonly compare = output();
  readonly continueEditing = output();

  protected readonly text = fr.formView;
  protected readonly primaryClass = PRIMARY_BUTTON_CLASS;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly spinnerClass = SPINNER_CLASS;
  protected readonly sentence = computed(() => {
    const stale = this.stale();
    return stale ? staleSentence(stale) : '';
  });
}
