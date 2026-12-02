import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { AbstractControl, FormControl, ValidationErrors } from '@angular/forms';

import { fr } from '../../i18n/fr';
import { SECONDARY_BUTTON_CLASS } from '../buttons/button-classes';

/** Change of an image field: a new file, its removal, or nothing (`null`). */
export type ImageChange = File | 'remove' | null;

/** Accepted images (EF-62); the server checks the content again. */
export const IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg'];
export const IMAGE_MAX_BYTES = 1024 * 1024;

/** Client-side check of a chosen file: PNG or JPEG, 1 Mo at most. */
export function imageFileValidator(control: AbstractControl<ImageChange>): ValidationErrors | null {
  const value = control.value;
  if (!(value instanceof File)) {
    return null;
  }
  if (!IMAGE_TYPES.includes(value.type)) {
    return { imageType: fr.imageUpload.invalidType };
  }
  if (value.size > IMAGE_MAX_BYTES) {
    return { imageSize: fr.imageUpload.tooLarge };
  }
  return null;
}

/** Form value of an image field for a multipart request: new file, removal flag, or nothing. */
export function imageRequestFields(
  name: string,
  change: ImageChange,
): Record<string, Blob | boolean> {
  if (change instanceof File) {
    return { [name]: change };
  }
  return change === 'remove' ? { [`remove_${name}`]: true } : {};
}

/**
 * Image field of the kit (logo, signature, stamp — EF-62): shows the saved image (`current`,
 * a `data:` URL) or the newly chosen one, a native file input (keyboard and screen reader
 * friendly) and « Retirer l’image ». Bound to a `FormControl<ImageChange>` inside an
 * `mc-form-field` whose `fieldId` is `inputId`.
 */
@Component({
  selector: 'mc-image-upload',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3' },
  template: `
    <div
      data-testid="image-preview"
      class="flex h-24 w-40 shrink-0 items-center justify-center overflow-hidden rounded-card border border-border bg-surface-muted"
    >
      @if (preview(); as src) {
        <img [src]="src" [alt]="alt()" class="max-h-full max-w-full object-contain" />
      } @else {
        <span class="px-2 text-center text-12 text-text-muted" data-testid="image-empty">{{
          text.empty
        }}</span>
      }
    </div>
    <div class="flex min-w-0 flex-col gap-2">
      <div class="flex flex-wrap items-center gap-2">
        <!-- Native input kept for the keyboard and screen readers; its English browser text
             is replaced by a French button (UI text in French, the coding conventions §6). -->
        <input
          #fileInput
          type="file"
          data-testid="image-input"
          class="peer sr-only"
          [id]="inputId()"
          [accept]="accept"
          [attr.aria-invalid]="invalid()"
          [attr.aria-describedby]="describedBy()"
          (change)="onFile($event)"
        />
        <label
          aria-hidden="true"
          data-testid="image-choose"
          [for]="inputId()"
          [class]="
            secondaryClass +
            ' cursor-pointer whitespace-nowrap peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary'
          "
        >
          {{ text.choose }}
        </label>
        <span class="truncate text-13 text-text-muted" data-testid="image-name">{{
          chosenName() ?? text.noFile
        }}</span>
      </div>
      @if (preview()) {
        <button
          type="button"
          data-testid="image-remove"
          [class]="secondaryClass + ' self-start'"
          (click)="remove()"
        >
          {{ text.remove }}
        </button>
      }
    </div>
  `,
})
export class ImageUpload {
  readonly inputId = input.required<string>();
  readonly control = input.required<FormControl<ImageChange>>();
  /** Saved image (`data:` URL), null when there is none. */
  readonly current = input<string | null>(null);
  /** Text alternative of the preview (« Logo du cabinet »). */
  readonly alt = input.required<string>();
  readonly invalid = input(false);
  readonly describedBy = input<string | null>(null);

  protected readonly text = fr.imageUpload;
  protected readonly secondaryClass = SECONDARY_BUTTON_CLASS;
  protected readonly accept = IMAGE_TYPES.join(',');

  private readonly chosenUrl = signal<string | null>(null);
  protected readonly chosenName = signal<string | null>(null);
  private readonly value = signal<ImageChange>(null);
  private readonly fileInput = viewChild.required<ElementRef<HTMLInputElement>>('fileInput');

  protected readonly preview = computed(() => {
    const value = this.value();
    if (value === 'remove') return null;
    if (value instanceof File) return this.chosenUrl();
    return this.current();
  });

  constructor() {
    // Follows the control, including a reset of the form (back to the saved image).
    effect((onCleanup) => {
      const control = this.control();
      untracked(() => this.value.set(control.value));
      const subscription = control.valueChanges.subscribe((value) => {
        this.value.set(value);
        if (!(value instanceof File)) {
          this.revoke();
          this.chosenName.set(null);
          this.fileInput().nativeElement.value = '';
        }
      });
      onCleanup(() => subscription.unsubscribe());
    });
    inject(DestroyRef).onDestroy(() => this.revoke());
  }

  protected onFile(event: Event): void {
    const field = event.target as HTMLInputElement;
    const file = field.files?.[0] ?? null;
    this.revoke();
    if (file) {
      this.chosenUrl.set(URL.createObjectURL(file));
    }
    this.chosenName.set(file?.name ?? null);
    this.update(file);
  }

  protected remove(): void {
    this.revoke();
    this.update(this.current() ? 'remove' : null);
  }

  private update(value: ImageChange): void {
    const control = this.control();
    control.setValue(value);
    control.markAsDirty();
    control.markAsTouched();
  }

  private revoke(): void {
    const url = this.chosenUrl();
    if (url) {
      URL.revokeObjectURL(url);
      this.chosenUrl.set(null);
    }
  }
}
