/**
 * Button looks of the view kit (tokens only). Every submit button also shows a spinner
 * and is disabled while its request is pending (cahier §9.4).
 */
export const PRIMARY_BUTTON_CLASS =
  'inline-flex h-10 items-center justify-center gap-2 rounded-control bg-primary px-4 ' +
  'text-sm font-semibold text-on-primary transition-colors duration-fast ' +
  'hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60';

export const SECONDARY_BUTTON_CLASS =
  'inline-flex h-10 items-center justify-center gap-2 rounded-control border ' +
  'border-border-strong bg-surface px-4 text-sm font-medium text-text transition-colors ' +
  'duration-fast hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-60';

/** Confirm button of a destructive action (its dialog names the item, cahier §9.4). */
export const DANGER_BUTTON_CLASS =
  'inline-flex h-10 items-center justify-center gap-2 rounded-control bg-danger px-4 ' +
  'text-sm font-semibold text-on-status transition-colors duration-fast hover:opacity-90 ' +
  'disabled:cursor-not-allowed disabled:opacity-60';

export const LINK_CLASS =
  'text-sm font-medium text-primary underline-offset-2 hover:text-primary-hover hover:underline';

/** Small spinner for pending buttons; decorative, the button text says what happens. */
export const SPINNER_CLASS =
  'inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent';
