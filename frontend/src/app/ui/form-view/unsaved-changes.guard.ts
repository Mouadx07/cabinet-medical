import { CanDeactivateFn } from '@angular/router';

/** A screen that may hold changes not saved yet (it delegates to its `mc-form-view`). */
export interface HasUnsavedChanges {
  canLeave(): boolean | Promise<boolean>;
}

/**
 * Asks before leaving a screen with unsaved changes (cahier §9.4): add it as
 * `canDeactivate: [unsavedChangesGuard]` on every route of a form screen.
 */
export const unsavedChangesGuard: CanDeactivateFn<HasUnsavedChanges> = (component) =>
  component?.canLeave() ?? true;
