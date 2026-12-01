import { A11yModule } from '@angular/cdk/a11y';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

let nextId = 0;

/**
 * Modal window of the view kit: focus trapped inside and moved to the first focusable
 * element (or `[cdkFocusInitial]`), Escape emits `dismissed` only when `dismissible`.
 * `opaque` hides the page completely (session expired: nothing of the previous screen
 * stays readable on an unattended computer). Pair it with `inert` on the page content.
 */
@Component({
  selector: 'mc-modal-dialog',
  imports: [A11yModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open()) {
      <div
        class="fixed inset-0 z-40 flex items-center justify-center px-4 py-8"
        [class]="opaque() ? 'bg-bg' : 'bg-backdrop'"
        data-testid="modal-backdrop"
      >
        <section
          [attr.role]="dialogRole()"
          aria-modal="true"
          tabindex="-1"
          [attr.aria-labelledby]="headingId"
          [attr.aria-describedby]="bodyId"
          cdkTrapFocus
          [cdkTrapFocusAutoCapture]="true"
          (keydown.escape)="onEscape()"
          class="w-full rounded-card border border-border bg-surface p-6 text-text shadow-overlay"
          [class.max-w-md]="!wide()"
          [class.max-w-2xl]="wide()"
        >
          <h2 [id]="headingId" class="text-lg font-semibold">{{ heading() }}</h2>
          <div [id]="bodyId" class="mt-2 text-sm text-text-muted">
            <ng-content select="[body]" />
          </div>
          <div class="mt-4">
            <ng-content />
          </div>
        </section>
      </div>
    }
  `,
})
export class ModalDialog {
  readonly open = input.required<boolean>();
  readonly heading = input.required<string>();
  readonly dialogRole = input<'dialog' | 'alertdialog'>('dialog');
  readonly opaque = input(false);
  readonly dismissible = input(false);
  /** Wider window for content such as a comparison table. */
  readonly wide = input(false);
  readonly dismissed = output();

  private readonly id = nextId++;
  protected readonly headingId = `mc-modal-${this.id}-heading`;
  protected readonly bodyId = `mc-modal-${this.id}-body`;

  protected onEscape(): void {
    if (this.dismissible()) {
      this.dismissed.emit();
    }
  }
}
